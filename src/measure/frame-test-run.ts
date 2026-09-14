/**
 * R7 driver: runs the frame test against a llama.cpp server from inside the harness container (G7)
 * and writes the report. Every parameter is required; none has a default.
 *
 *   bun src/measure/frame-test-run.ts --headers original|record:FILE --heldout FILE --out FILE \
 *     --n-probs N --resamples R --seed S --level L --health-wait-seconds W \
 *     --sampler-image DIGEST --harness-image DIGEST --model-file-sha256 HEX
 *   LLAMA_SERVER_URL=http://sampler:8080
 *
 * `original` tests the reviewed version-1 headers; `record:FILE` tests the current headers of an
 * EMP-6 record file.
 */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseNdjson } from "../record/store.ts";
import { HttpLlamaClient, type LlamaClient } from "../sampler/llama-client.ts";
import { INTERFACE_HEADER_V1, ORIGINAL_HEADERS } from "../scaffolds/emp6/index.ts";
import { frameTestSubjects, runFrameTest, subjectsFromHeaders } from "./frame-test.ts";
import { parseRunArgs } from "./steering-run.ts";

export function parseFrameTestArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ReturnType<typeof parseRunArgs> & { readonly headers: string } {
  const at = argv.indexOf("--headers");
  const headers = at === -1 ? undefined : argv[at + 1];
  if (headers === undefined || !(headers === "original" || /^record:.+/.test(headers))) {
    throw new TypeError("missing --headers original|record:FILE");
  }
  const rest = [...argv.slice(0, at), ...argv.slice(at + 2)];
  return { ...parseRunArgs(rest, env), headers };
}

async function waitHealthy(client: LlamaClient, seconds: number): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const health = await client.health().catch(() => ({ status: "error" as const }));
    if (health.status === "ok") return;
    if (Date.now() > deadline) throw new Error(`server not healthy after ${seconds}s`);
    await Bun.sleep(5000);
  }
}

if (import.meta.main) {
  const args = parseFrameTestArgs(Bun.argv.slice(2), Bun.env);
  const client = new HttpLlamaClient(args.serverUrl);
  await waitHealthy(client, args.healthWaitSeconds);
  const subjects =
    args.headers === "original"
      ? subjectsFromHeaders(ORIGINAL_HEADERS)
      : frameTestSubjects(parseNdjson(await Bun.file(args.headers.slice("record:".length)).text()));
  const started = new Date().toISOString();
  const report = await runFrameTest(client, {
    interfaceText: INTERFACE_HEADER_V1.text,
    subjects,
    heldOut: JSON.parse(await Bun.file(args.heldout).text()),
    params: args.params,
  });
  await mkdir(dirname(args.out), { recursive: true });
  await Bun.write(
    args.out,
    JSON.stringify(
      {
        started,
        finished: new Date().toISOString(),
        provenance: args.provenance,
        headers: args.headers,
        report,
      },
      null,
      2,
    ),
  );
  for (const subject of report.subjects) {
    const c = subject.coarsened.coefficient;
    const value =
      c === undefined ? "n/a" : `${c.mean.toFixed(4)} [${c.low.toFixed(4)}, ${c.high.toFixed(4)}]`;
    console.log(
      `${subject.key} tokens ${subject.header_tokens} coarsened ${value} known ${subject.coarsened.known} UNKNOWN ${subject.coarsened.unknown}${subject.same_as ? ` same_as ${subject.same_as}` : ""}`,
    );
  }
  for (const pair of report.paired) console.log(`${pair.key} vs ${pair.against}: ${pair.label}`);
  for (const pair of report.pairwise) {
    console.log(
      `pairwise ${pair.a}-${pair.b} ${pair.mean_coarsened_kl?.toFixed(4) ?? "n/a"} (descriptive)`,
    );
  }
}
