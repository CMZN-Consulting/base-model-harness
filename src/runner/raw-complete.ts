import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { HttpLlamaClient } from "../sampler/llama-client.ts";

const usage = "Usage: raw-complete --endpoint http://HOST:PORT --max-tokens N";

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      endpoint: { type: "string" },
      "max-tokens": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const url =
    values.endpoint && URL.canParse(values.endpoint)
      ? new URL(values.endpoint)
      : null;
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "--endpoint must be an HTTP(S) server origin without credentials or a path",
    );
  }
  const limitText = values["max-tokens"] ?? "";
  const limit = Number(limitText);
  if (!/^[1-9]\d*$/.test(limitText) || !Number.isSafeInteger(limit)) {
    throw new Error("--max-tokens must be a positive integer");
  }

  const endpoint = url.origin;
  const client = new HttpLlamaClient(endpoint, (target, init) =>
    fetch(target, {
      ...init,
      redirect: "error",
      ...(init.method === "GET" ? { signal: AbortSignal.timeout(5000) } : {}),
    }),
  );
  async function checkHealth(): Promise<boolean> {
    try {
      const { status } = await client.health();
      if (status !== "ok") throw new Error(status);
      return true;
    } catch (error) {
      console.error("Endpoint unavailable at %s: %s", endpoint, message(error));
      return false;
    }
  }
  async function complete(prompt: string): Promise<boolean> {
    try {
      const reply = await client.complete({
        prompt,
        n_predict: limit,
        cache_prompt: false,
      });
      await Bun.write(Bun.stdout, reply.content);
      if (process.stdout.isTTY && !reply.content.endsWith("\n"))
        process.stderr.write("\n");
      console.error("stop: %s", reply.stop_type ?? "unknown");
      return true;
    } catch (error) {
      console.error("Completion failed: %s", message(error));
      return false;
    }
  }

  let ready = await checkHealth();
  if (!process.stdin.isTTY) {
    if (!ready) return 1;
    const prompt = await Bun.stdin.text();
    if (!prompt.length) {
      console.error("Empty input; no completion requested.");
      return 1;
    }
    return (await complete(prompt)) ? 0 : 1;
  }

  console.error(
    "Anonymous raw completion · %s · maximum %d tokens per prompt",
    endpoint,
    limit,
  );
  if (ready)
    console.error(
      "Ready. Enter one prompt per line. Ctrl-D closes the seat client.",
    );
  else
    console.error(
      "Enter a prompt to recheck the endpoint. Ctrl-D closes the seat client.",
    );
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const prompt of lines) {
    if (prompt.length === 0) continue;
    if (!ready) ready = await checkHealth();
    if (!ready) {
      console.error(
        "Prompt was not sent. Enter it again when the endpoint is ready.",
      );
      continue;
    }
    ready = await complete(prompt);
  }
  return 0;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(message(error));
    process.exitCode = 1;
  }
}
