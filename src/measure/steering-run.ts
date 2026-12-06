/**
 * §5.2 driver: measures every EMP-5 frame's steering coefficient against a llama.cpp server and
 * writes the report. Runs inside the harness container (G7), where the server is reachable only on
 * the internal network. Every parameter is required; none has a default.
 *
 *   bun src/measure/steering-run.ts --heldout FILE --out FILE --n-probs N \
 *     --resamples R --seed S --level L --health-wait-seconds W \
 *     --sampler-image DIGEST --harness-image DIGEST --model-file-sha256 HEX
 * The two image digests and the model file's SHA-256 are measured on the host and recorded in the
 * report; the container can see none of them.
 *   LLAMA_SERVER_URL=http://sampler:8080
 */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { HttpLlamaClient, type LlamaClient } from "../sampler/llama-client.ts";
import {
  CONTROL_FRAME,
  E_FRAMES,
  M1_DIVERGENCE,
} from "../scaffolds/emp5/index.ts";
import {
  measureSteering,
  steeringSubjects,
  type SteeringParams,
} from "./steering.ts";

export type RunProvenance = {
  readonly sampler_image: string;
  readonly harness_image: string;
  readonly model_file_sha256: string;
};

export type RunArgs = {
  readonly provenance: RunProvenance;
  readonly heldout: string;
  readonly out: string;
  readonly params: SteeringParams;
  readonly healthWaitSeconds: number;
  readonly serverUrl: string;
};

const FLAGS = [
  "heldout",
  "out",
  "n-probs",
  "resamples",
  "seed",
  "level",
  "health-wait-seconds",
  "sampler-image",
  "harness-image",
  "model-file-sha256",
];

const DIGEST = /^sha256:[0-9a-f]{64}$/;

export function parseRunArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): RunArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index] ?? "";
    const value = argv[index + 1];
    if (
      !flag.startsWith("--") ||
      !FLAGS.includes(flag.slice(2)) ||
      value === undefined
    ) {
      throw new TypeError(`unexpected argument ${flag}`);
    }
    values.set(flag.slice(2), value);
  }
  const missing = FLAGS.filter((flag) => !values.has(flag));
  if (missing.length > 0)
    throw new TypeError(`missing --${missing.join(", --")}`);
  const number = (flag: string, integer: boolean): number => {
    const raw = values.get(flag) ?? "";
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) {
      throw new TypeError(`--${flag} is not a number`);
    }
    if (integer && !Number.isInteger(parsed))
      throw new TypeError(`--${flag} is not an integer`);
    return parsed;
  };
  const serverUrl = env["LLAMA_SERVER_URL"];
  if (serverUrl === undefined || serverUrl.length === 0)
    throw new TypeError("LLAMA_SERVER_URL is not set");
  const provenance = {
    sampler_image: values.get("sampler-image") as string,
    harness_image: values.get("harness-image") as string,
    model_file_sha256: values.get("model-file-sha256") as string,
  };
  if (
    !DIGEST.test(provenance.sampler_image) ||
    !DIGEST.test(provenance.harness_image)
  ) {
    throw new TypeError("image digests must be sha256:<64 hex>");
  }
  if (!/^[0-9a-f]{64}$/.test(provenance.model_file_sha256)) {
    throw new TypeError("--model-file-sha256 must be 64 hex characters");
  }
  return {
    provenance,
    heldout: values.get("heldout") as string,
    out: values.get("out") as string,
    params: {
      n_probs: number("n-probs", true),
      bootstrap: {
        resamples: number("resamples", true),
        seed: number("seed", true),
        level: number("level", false),
      },
    },
    healthWaitSeconds: number("health-wait-seconds", false),
    serverUrl,
  };
}

async function waitHealthy(
  client: LlamaClient,
  seconds: number,
): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const health = await client
      .health()
      .catch((error: unknown) => ({ status: "error", detail: String(error) }));
    if (health.status === "ok") return;
    if (Date.now() > deadline)
      throw new Error(
        `server not healthy after ${seconds}s: ${JSON.stringify(health)}`,
      );
    await Bun.sleep(5000);
  }
}

if (import.meta.main) {
  const args = parseRunArgs(Bun.argv.slice(2), Bun.env);
  const client = new HttpLlamaClient(args.serverUrl);
  await waitHealthy(client, args.healthWaitSeconds);
  const heldOut: unknown = JSON.parse(await Bun.file(args.heldout).text());
  const started = new Date().toISOString();
  const report = await measureSteering(
    client,
    steeringSubjects(E_FRAMES, CONTROL_FRAME, M1_DIVERGENCE),
    E_FRAMES,
    heldOut,
    args.params,
    (line) => console.error(`[steering] ${new Date().toISOString()} ${line}`),
  );
  await mkdir(dirname(args.out), { recursive: true });
  await Bun.write(
    args.out,
    JSON.stringify(
      {
        started,
        finished: new Date().toISOString(),
        provenance: args.provenance,
        report,
      },
      null,
      2,
    ),
  );
  for (const subject of report.subjects) {
    const line = Object.entries(subject.rules)
      .map(([rule, summary]) => {
        const c = summary.coefficient;
        const value =
          c === undefined
            ? "n/a"
            : `${c.mean.toFixed(4)} [${c.low.toFixed(4)}, ${c.high.toFixed(4)}]`;
        return `${rule}: ${value} known ${summary.known} UNKNOWN ${summary.unknown}`;
      })
      .join(" | ");
    console.log(
      `${subject.key} ${subject.frame_hash.slice(0, 12)} ${subject.adequacy} ${line}`,
    );
  }
}
