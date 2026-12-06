import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(
  new URL("../src/runner/raw-complete.ts", import.meta.url),
);
const adapter = fileURLToPath(
  new URL("../bin/workplace-adapt-raw", import.meta.url),
);

async function run(
  endpoint: string,
  input: string,
  limit = "8",
  launch = [process.execPath, cli],
) {
  const child = Bun.spawn(
    [...launch, "--endpoint", endpoint, "--max-tokens", limit],
    {
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

function fixture(serve: (request: Request) => Response | Promise<Response>) {
  const paths: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      paths.push(request.method + " " + new URL(request.url).pathname);
      return serve(request);
    },
  });
  return {
    paths,
    endpoint: server.url.origin,
    [Symbol.dispose]: () => server.stop(true),
  };
}

test("pipes preserve the full raw prompt and completion bytes; the actual stop reason goes to stderr", async () => {
  const prompt = "  input\ncontinued →\n";
  const content = "  réponse\n ";
  const bodies: unknown[] = [];
  using service = fixture(async (request) => {
    if (request.method === "GET") return Response.json({ status: "ok" });
    bodies.push(await request.json());
    return Response.json({ content, stop_type: "limit" });
  });
  const result = await run(service.endpoint, prompt);
  expect(result).toEqual({ code: 0, stdout: content, stderr: "stop: limit\n" });
  expect(service.paths).toEqual(["GET /health", "POST /completion"]);
  expect(bodies).toEqual([
    { prompt, n_predict: 8, cache_prompt: false, stream: false },
  ]);
});

test("the v1 seat adapter forwards the raw request, completion, and exit status", async () => {
  const prompt = "  operator input\n$HOME ; ---\n";
  const requests: unknown[] = [];
  using service = fixture(async (request) => {
    if (request.method === "GET") return Response.json({ status: "ok" });
    requests.push(await request.json());
    return Response.json({ content: " reply\n", stop_type: "limit" });
  });
  const launch = [adapter, "--workplace-seat-v1"];
  expect(await run(service.endpoint, prompt, "7", launch)).toEqual({
    code: 0,
    stdout: " reply\n",
    stderr: "stop: limit\n",
  });
  expect((await run(service.endpoint, prompt, "7 9", launch)).code).toBe(1);
  expect(service.paths).toEqual(["GET /health", "POST /completion"]);
  expect(requests).toEqual([
    { prompt, n_predict: 7, cache_prompt: false, stream: false },
  ]);
});

test("the raw adapter requires v1 before it can contact the endpoint", async () => {
  using service = fixture(() => Response.json({ status: "ok" }));
  for (const prefix of [[adapter], [adapter, "--workplace-seat-v2"]]) {
    const result = await run(service.endpoint, "x", "8", prefix);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("expected --workplace-seat-v1");
    expect(result.stdout).toBe("");
  }
  expect(service.paths).toEqual([]);
});

test("a stop with no reported cause stays unknown", async () => {
  using service = fixture(() => Response.json({ content: "", stop: true }));
  expect(await run(service.endpoint, "hello")).toEqual({
    code: 0,
    stdout: "",
    stderr: "stop: unknown\n",
  });
});

test("loading endpoint and empty input each finish without sending a generation", async () => {
  using loading = fixture(() => new Response("loading", { status: 503 }));
  const unavailable = await run(loading.endpoint, "hello");
  expect(unavailable.code).toBe(1);
  expect(unavailable.stderr).toContain("Endpoint unavailable");
  expect(loading.paths).toEqual(["GET /health"]);
  using ready = fixture(() => Response.json({ status: "ok" }));
  expect((await run(ready.endpoint, "")).code).toBe(1);
  expect(ready.paths).toEqual(["GET /health"]);
});

test("a failed generation exits with one attempt", async () => {
  using service = fixture((request) =>
    request.method === "GET"
      ? new Response("ready")
      : new Response("failure", { status: 503 }),
  );
  const result = await run(service.endpoint, "hello");
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Completion failed");
  expect(service.paths).toEqual(["GET /health", "POST /completion"]);
});

test("invalid options are refused before contacting the endpoint", async () => {
  using service = fixture(() => new Response());
  expect((await run(service.endpoint, "hello", "-1")).code).toBe(1);
  expect((await run(service.endpoint + "/ignored", "hello")).code).toBe(1);
  expect(service.paths).toEqual([]);
});
