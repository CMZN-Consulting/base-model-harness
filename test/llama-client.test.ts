import { describe, expect, test } from "bun:test";
import {
  HttpLlamaClient,
  parseCompletion,
  type Fetch,
} from "../src/sampler/llama-client.ts";

type Call = { readonly url: string; readonly init: RequestInit };

function fakeFetch(respond: (call: Call) => Response): {
  fetcher: Fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    fetcher: (url, init) => {
      const call = { url, init };
      calls.push(call);
      return Promise.resolve(respond(call));
    },
  };
}

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("llama.cpp client transport (no server: fetch is injected)", () => {
  test("complete posts non-streaming JSON to /completion and parses probabilities in id + logprob form", async () => {
    const { fetcher, calls } = fakeFetch(() =>
      json({
        content: " Yes",
        stop: true,
        stopping_word: "",
        tokens_predicted: 1,
        tokens_evaluated: 42,
        completion_probabilities: [
          {
            id: 7,
            token: " Yes",
            bytes: [],
            logprob: -0.1,
            top_logprobs: [
              { id: 7, token: " Yes", bytes: [], logprob: -0.1 },
              { id: 9, token: " No", bytes: [], logprob: -2.4 },
            ],
          },
        ],
      }),
    );
    const client = new HttpLlamaClient("http://sampler:8080", fetcher);
    const response = await client.complete({
      prompt: ["base", 7],
      n_predict: 1,
      n_probs: 2,
    });
    expect(calls[0]?.url).toBe("http://sampler:8080/completion");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      prompt: ["base", 7],
      n_predict: 1,
      n_probs: 2,
      stream: false,
    });
    expect(response.tokens_predicted).toBe(1);
    expect(response.tokens_evaluated).toBe(42);
    expect(
      response.completion_probabilities?.[0]?.top_logprobs.map((c) => c.id),
    ).toEqual([7, 9]);
  });

  test("the stop reason is read from stop_type, or from an older server's per-reason flags, and never guessed", () => {
    expect(
      parseCompletion({ content: "", stop: true, stop_type: "eos" }).stop_type,
    ).toBe("eos");
    expect(
      parseCompletion({
        content: "",
        stop: true,
        stop_type: "word",
        stopping_word: "x",
      }).stop_type,
    ).toBe("word");
    expect(
      parseCompletion({ content: "", stop: true, stopped_limit: true })
        .stop_type,
    ).toBe("limit");
    expect(
      parseCompletion({ content: "", stop: true, stopped_eos: true }).stop_type,
    ).toBe("eos");
    expect(
      parseCompletion({ content: "", stop: true }).stop_type,
    ).toBeUndefined();
    expect(
      parseCompletion({ content: "", stop: true, stop_type: "sleepy" })
        .stop_type,
    ).toBeUndefined();
  });

  test("a streaming request is refused before anything is sent", async () => {
    const { fetcher, calls } = fakeFetch(() => json({}));
    const client = new HttpLlamaClient("http://sampler:8080", fetcher);
    await expect(
      client.complete({ prompt: "x", stream: true }),
    ).rejects.toThrow(/pieces/);
    expect(calls).toHaveLength(0);
  });

  test("a candidate list in any other form is dropped whole, never partly kept", () => {
    const legacy = parseCompletion({
      content: "x",
      stop: true,
      completion_probabilities: [
        { content: "x", probs: [{ tok_str: "x", prob: 0.9 }] },
      ],
    });
    expect(legacy.completion_probabilities).toBeUndefined();
    const mixed = parseCompletion({
      content: "x",
      stop: true,
      completion_probabilities: [
        {
          id: 1,
          token: "x",
          logprob: -1,
          top_logprobs: [
            { id: 1, token: "x", logprob: -1 },
            { id: 2, token: "y", prob: 0.1 },
          ],
        },
      ],
    });
    expect(mixed.completion_probabilities).toBeUndefined();
    expect(() => parseCompletion({ stop: true })).toThrow(/content/);
  });

  test("tokenize sends add_special false; health maps 503 to loading", async () => {
    const { fetcher, calls } = fakeFetch((call) =>
      call.url.endsWith("/tokenize")
        ? json({ tokens: [1, 2] })
        : json({ error: "loading" }, 503),
    );
    const client = new HttpLlamaClient("http://sampler:8080", fetcher);
    expect(await client.tokenize(" Yes")).toEqual([1, 2]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      content: " Yes",
      add_special: false,
    });
    expect((await client.health()).status).toBe("loading model");
  });
});
