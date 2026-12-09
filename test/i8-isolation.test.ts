import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SITTING_LLAMA_URL,
  assertLoopbackLlamaUrl,
  isCommonRoomEnabled,
  resolveSittingLlamaUrl,
} from "../src/runner/sitting-session.ts";
import {
  assertNotProductionBus,
  resolveChatWsUrl,
} from "../src/runner/sitting-chat.ts";
import { assertListenerUrl } from "../src/runner/sitting-listen.ts";

type DockerInstruction = {
  readonly instruction: string;
  readonly args: string;
  readonly raw: string;
};

function parseDockerfile(content: string): readonly DockerInstruction[] {
  const lines = content.split(/\r?\n/);
  const physicalLines: string[] = [];
  let buffer = "";

  for (const line of lines) {
    const trimmed = line.trim();
    if (buffer === "" && (trimmed.startsWith("#") || trimmed === "")) {
      continue;
    }
    const rightTrimmed = line.trimEnd();
    if (rightTrimmed.endsWith("\\")) {
      buffer += rightTrimmed.slice(0, -1) + " ";
    } else {
      buffer += line;
      if (buffer.trim().length > 0 && !buffer.trim().startsWith("#")) {
        physicalLines.push(buffer.trim());
      }
      buffer = "";
    }
  }
  if (buffer.trim().length > 0 && !buffer.trim().startsWith("#")) {
    physicalLines.push(buffer.trim());
  }

  const instructions: DockerInstruction[] = [];
  for (const physical of physicalLines) {
    const match = physical.match(/^([A-Za-z]+)\s+(.*)$/s);
    if (match && match[1] !== undefined && match[2] !== undefined) {
      instructions.push({
        instruction: match[1].toUpperCase(),
        args: match[2].trim(),
        raw: physical,
      });
    }
  }
  return instructions;
}

const DOCKERFILE_PATH = fileURLToPath(
  new URL("../Dockerfile", import.meta.url),
);
const HAS_DOCKERFILE = existsSync(DOCKERFILE_PATH);

describe("I8 — isolation as a host property", () => {
  test.skipIf(!HAS_DOCKERFILE)(
    HAS_DOCKERFILE
      ? "static Dockerfile G7 pins: pinned FROM digest, bun user, /app/data volume, no EXPOSE or ADD, bounded COPY sources"
      : "static Dockerfile G7 pins (skipped: Dockerfile is not packaged in the runtime image)",
    async () => {
      const dockerfileText = await Bun.file(DOCKERFILE_PATH).text();
      const instructions = parseDockerfile(dockerfileText);

      // Continuation handling check: RUN with DEBIAN_SNAPSHOT spans multiple lines joined into one
      const debianRun = instructions.find(
        (i) => i.instruction === "RUN" && i.args.includes("DEBIAN_SNAPSHOT"),
      );
      expect(debianRun).toBeDefined();
      expect(debianRun?.args).toContain("apt-get --snapshot");
      expect(debianRun?.args).toContain(
        "install -y --no-install-recommends git",
      );
      expect(debianRun?.args).toContain("rm -rf /var/lib/apt/lists/*");

      // Exactly one FROM digest-pinned with /@sha256:[0-9a-f]{64}$/
      const froms = instructions.filter((i) => i.instruction === "FROM");
      expect(froms).toHaveLength(1);
      expect(froms[0]?.args).toMatch(/@sha256:[0-9a-f]{64}$/);

      // Final USER is bun
      const users = instructions.filter((i) => i.instruction === "USER");
      expect(users.length).toBeGreaterThan(0);
      expect(users.at(-1)?.args).toBe("bun");

      // VOLUME pins /app/data
      const volumes = instructions.filter((i) => i.instruction === "VOLUME");
      expect(volumes).toHaveLength(1);
      expect(volumes[0]?.args).toBe('["/app/data"]');

      // No ENV instruction bakes in credentials or secrets
      const envs = instructions.filter((i) => i.instruction === "ENV");
      for (const env of envs) {
        expect(env.args).not.toMatch(/SECRET|TOKEN|PASSWORD|API_KEY/i);
      }

      // Zero EXPOSE instructions
      expect(
        instructions.filter((i) => i.instruction === "EXPOSE"),
      ).toHaveLength(0);

      // Zero ADD instructions
      expect(instructions.filter((i) => i.instruction === "ADD")).toHaveLength(
        0,
      );

      // Zero wildcard COPY . / COPY ./ / COPY * and zero .env in COPY sources, plus explicit LICENSE and NOTICE copy presence
      const copies = instructions.filter((i) => i.instruction === "COPY");
      expect(copies.length).toBeGreaterThan(0);
      const allSources = copies.flatMap((i) =>
        i.args
          .split(/\s+/)
          .filter((part) => !part.startsWith("--"))
          .slice(0, -1),
      );

      for (const source of allSources) {
        expect(
          source === "." ||
            source === "./" ||
            source === ".." ||
            source === "../" ||
            source.startsWith("*"),
        ).toBe(false);
        expect(source.includes(".env")).toBe(false);
      }

      expect(allSources).toContain("LICENSE");
      expect(allSources).toContain("NOTICE");
    },
  );

  test("assertLoopbackLlamaUrl and resolveSittingLlamaUrl enforce loopback hosts and reject invalid or remote targets", () => {
    expect(DEFAULT_SITTING_LLAMA_URL).toBe("http://127.0.0.1:8084");

    // Defaults: unset, empty, and whitespace-only resolve to default URL
    expect(resolveSittingLlamaUrl({})).toBe("http://127.0.0.1:8084");
    expect(resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "" })).toBe(
      "http://127.0.0.1:8084",
    );
    expect(resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "   " })).toBe(
      "http://127.0.0.1:8084",
    );
    expect(resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "\t\n" })).toBe(
      "http://127.0.0.1:8084",
    );

    // Valid loopback targets pass through unchanged
    expect(assertLoopbackLlamaUrl("http://127.0.0.1:8084")).toBe(
      "http://127.0.0.1:8084",
    );
    expect(assertLoopbackLlamaUrl("http://localhost:8084")).toBe(
      "http://localhost:8084",
    );
    expect(assertLoopbackLlamaUrl("http://LocalHost:8084")).toBe(
      "http://LocalHost:8084",
    );
    expect(assertLoopbackLlamaUrl("http://[::1]:8084")).toBe(
      "http://[::1]:8084",
    );
    expect(assertLoopbackLlamaUrl("  http://127.0.0.1:8084  ")).toBe(
      "http://127.0.0.1:8084",
    );
    expect(assertLoopbackLlamaUrl("https://127.0.0.1:8443/v1")).toBe(
      "https://127.0.0.1:8443/v1",
    );
    expect(
      resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "http://127.0.0.1:9000" }),
    ).toBe("http://127.0.0.1:9000");
    expect(
      resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "http://localhost:9000" }),
    ).toBe("http://localhost:9000");
    expect(
      resolveSittingLlamaUrl({ KAYA_LLAMA_URL: "http://[::1]:8084" }),
    ).toBe("http://[::1]:8084");

    // Non-loopback hosts throw
    const nonLoopback = [
      "http://192.168.1.5:8084",
      "http://10.0.0.9:8084",
      "http://example.com:8084",
      "http://0.0.0.0:8084",
      "http://127.0.0.1.evil.test:8084",
    ];
    for (const url of nonLoopback) {
      expect(() => assertLoopbackLlamaUrl(url)).toThrow();
      expect(() => resolveSittingLlamaUrl({ KAYA_LLAMA_URL: url })).toThrow();
    }

    // Non-HTTP schemes throw
    const nonHttp = [
      "file:///etc/hosts",
      "ws://127.0.0.1:8084",
      "ftp://127.0.0.1:8084",
    ];
    for (const url of nonHttp) {
      expect(() => assertLoopbackLlamaUrl(url)).toThrow();
      expect(() => resolveSittingLlamaUrl({ KAYA_LLAMA_URL: url })).toThrow();
    }

    // Embedded credentials throw
    const credUrls = [
      "http://user:pass@127.0.0.1:8084",
      "http://user@127.0.0.1:8084",
      "http://:pass@127.0.0.1:8084",
    ];
    for (const url of credUrls) {
      expect(() => assertLoopbackLlamaUrl(url)).toThrow();
      expect(() => resolveSittingLlamaUrl({ KAYA_LLAMA_URL: url })).toThrow();
    }

    // Malformed URLs throw
    const malformed = [
      "",
      "   ",
      "not-a-url",
      "127.0.0.1:8084",
      "http://",
      "://invalid",
    ];
    for (const url of malformed) {
      expect(() => assertLoopbackLlamaUrl(url)).toThrow();
      if (url.trim().length > 0) {
        expect(() => resolveSittingLlamaUrl({ KAYA_LLAMA_URL: url })).toThrow();
      }
    }
  });

  test("host-sitting chat and common-room boundary: switch parsing, port 9110 refusal, and listener loopback enforcement", () => {
    // isCommonRoomEnabled defaults to false
    expect(isCommonRoomEnabled({})).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: undefined })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "" })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "   " })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "off" })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "OFF" })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "true" })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "1" })).toBe(false);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "yes" })).toBe(false);

    // isCommonRoomEnabled is true only for "on" (case/whitespace-insensitive)
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "on" })).toBe(true);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "ON" })).toBe(true);
    expect(isCommonRoomEnabled({ KAYA_COMMON_ROOM: "  On  " })).toBe(true);

    // Production chat bus (port 9110) refused across assertNotProductionBus, resolveChatWsUrl, assertListenerUrl
    expect(() =>
      assertNotProductionBus("ws://127.0.0.1:9110/chat/ws"),
    ).toThrow();
    expect(() => assertNotProductionBus("ws://production.bus:9110")).toThrow();
    expect(() =>
      resolveChatWsUrl({ CHAT_WS_URL: "ws://127.0.0.1:9110/chat/ws" }),
    ).toThrow();
    expect(() =>
      resolveChatWsUrl({
        CHAT_TARGET: "host",
        CHAT_WS_URL_HOST: "ws://10.0.0.1:9110/chat/ws",
      }),
    ).toThrow();
    expect(() => assertListenerUrl("ws://127.0.0.1:9110/chat/ws")).toThrow();

    // assertListenerUrl refuses non-127.0.0.1 hosts
    expect(() => assertListenerUrl("ws://localhost:9210/chat/ws")).toThrow();
    expect(() => assertListenerUrl("ws://10.0.0.9:9210/chat/ws")).toThrow();
    expect(() => assertListenerUrl("ws://[::1]:9210/chat/ws")).toThrow();
    expect(() => assertListenerUrl("ws://192.168.1.5:9210/chat/ws")).toThrow();

    // assertListenerUrl accepts 127.0.0.1
    expect(assertListenerUrl("ws://127.0.0.1:9210/chat/ws")).toBe(
      "ws://127.0.0.1:9210/chat/ws",
    );
  });
});
