import { describe, expect, test } from "bun:test";
import { parseRunArgs } from "../src/measure/steering-run.ts";
import {
  adequacy,
  bootstrapMean,
  distributionRequest,
  klFromTopN,
  measureSteering,
  steeringPrompts,
  steeringSubjects,
  validateHeldOutSet,
  type HeldOutSet,
} from "../src/measure/steering.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  TokenLogprob,
} from "../src/sampler/llama-client.ts";
import { answerPrompt, m1Prompt } from "../src/scaffolds/emp5/frame.ts";
import {
  CONTROL_FRAME,
  E_FRAMES,
  M1_DIVERGENCE,
} from "../src/scaffolds/emp5/index.ts";

const list = (
  probabilities: Readonly<Record<number, number>>,
): TokenLogprob[] =>
  Object.entries(probabilities).map(([id, p]) => ({
    id: Number(id),
    token: `t${id}`,
    logprob: Math.log(p),
  }));

/** KL(P‖Q) over full distributions on a small vocabulary. */
function trueKl(p: readonly number[], q: readonly number[]): number {
  return p.reduce(
    (sum, pi, i) =>
      pi === 0 ? sum : sum + pi * Math.log(pi / (q[i] as number)),
    0,
  );
}

function topN(full: readonly number[], n: number): TokenLogprob[] {
  return full
    .map((p, id) => ({ id, token: `t${id}`, logprob: Math.log(p) }))
    .sort((a, b) => b.logprob - a.logprob)
    .slice(0, n);
}

const PARAMS = {
  n_probs: 5,
  bootstrap: { resamples: 200, seed: 11, level: 0.95 },
};

const HELD_OUT: HeldOutSet = {
  id: "fixture-heldout",
  version: "1",
  provenance: { class: "constructed", statement: "fixture" },
  contexts: [
    {
      id: "c1",
      question: "Is water wet?",
      continuation: " The first point is",
    },
    { id: "c2", question: "Does ice float?", continuation: " Consider first" },
  ],
  m1_texts: ["one", "two", "three", "four"],
};

class DistributionClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  constructor(
    private readonly distribution: (
      prompt: string,
    ) => TokenLogprob[] | undefined,
  ) {}
  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const top = this.distribution(String(request.prompt));
    return Promise.resolve({
      content: "x",
      stop: false,
      tokens_predicted: 1,
      tokens_evaluated: String(request.prompt).length,
      ...(top === undefined
        ? {}
        : {
            completion_probabilities: [
              { id: 0, token: "x", logprob: 0, top_logprobs: top },
            ],
          }),
    });
  }
  tokenize(): Promise<readonly number[]> {
    return Promise.resolve([]);
  }
  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
}

describe("§5.2 steering — the KL under top-n truncation", () => {
  test("identical lists give zero under both rules", () => {
    const p = list({ 1: 0.5, 2: 0.3, 3: 0.1 });
    for (const rule of ["strict-union", "coarsened-lower-bound"] as const) {
      expect(klFromTopN(p, p, rule)).toMatchObject({ status: "known", kl: 0 });
    }
  });

  test("with every token listed on both sides, the KL is the full KL including the rest bucket", () => {
    const p = [0.5, 0.3, 0.1, 0.1];
    const q = [0.25, 0.25, 0.25, 0.25];
    const expected = trueKl([0.5, 0.3, 0.2], [0.25, 0.25, 0.5]);
    for (const rule of ["strict-union", "coarsened-lower-bound"] as const) {
      const result = klFromTopN(
        topN(p, 2).concat(),
        topN(q, 4).filter((c) => c.id < 2),
        rule,
      );
      expect(result.status).toBe("known");
      if (result.status === "known")
        expect(result.kl).toBeCloseTo(expected, 12);
    }
  });

  test("a token listed on one side only makes strict-union UNKNOWN and names it; nothing is imputed", () => {
    const framed = list({ 1: 0.6, 2: 0.2 });
    const bare = list({ 1: 0.5, 3: 0.3 });
    const strict = klFromTopN(framed, bare, "strict-union");
    expect(strict).toMatchObject({
      status: "UNKNOWN",
      reason: "token listed on one side only",
    });
    expect([2, 3]).toContain((strict as { token_id: number }).token_id);
    const coarse = klFromTopN(framed, bare, "coarsened-lower-bound");
    expect(coarse.status).toBe("known");
    if (coarse.status === "known") {
      expect(coarse.listed_one_side).toBe(2);
      expect(coarse.kl).toBeCloseTo(trueKl([0.6, 0.4], [0.5, 0.5]), 12);
    }
  });

  test("the coarsened rule never exceeds the true KL, and equals it when nothing is truncated", () => {
    const next = ((seed: number) => () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    })(3);
    for (let trial = 0; trial < 200; trial += 1) {
      const raw = (n: number) => Array.from({ length: n }, () => next() + 1e-3);
      const norm = (xs: number[]) =>
        xs.map((x) => x / xs.reduce((a, b) => a + b, 0));
      const p = norm(raw(12));
      const q = norm(raw(12));
      const truth = trueKl(p, q);
      for (const n of [1, 3, 6, 12]) {
        const result = klFromTopN(
          topN(p, n),
          topN(q, n),
          "coarsened-lower-bound",
        );
        expect(result.status).toBe("known");
        if (result.status === "known") {
          expect(result.kl).toBeLessThanOrEqual(truth + 1e-12);
          if (n === 12) expect(result.kl).toBeCloseTo(truth, 10);
        }
      }
    }
  });

  test("malformed or impossible lists are UNKNOWN under both rules", () => {
    const good = list({ 1: 0.5 });
    const cases: [
      TokenLogprob[] | undefined,
      TokenLogprob[] | undefined,
      RegExp,
    ][] = [
      [undefined, good, /framed: no candidate list/],
      [good, [], /bare: no candidate list/],
      [[...good, ...good], good, /listed twice/],
      [list({ 1: 0.7, 2: 0.6 }), list({ 1: 0.5, 2: 0.1 }), /exceed one/],
      [
        list({ 1: 0.5 }),
        list({ 1: 1 }),
        /rest mass where bare rest mass is zero/,
      ],
    ];
    for (const [framed, bare, reason] of cases) {
      for (const rule of ["strict-union", "coarsened-lower-bound"] as const) {
        const result = klFromTopN(framed, bare, rule);
        expect(result.status).toBe("UNKNOWN");
        if (result.status === "UNKNOWN") expect(result.reason).toMatch(reason);
      }
    }
  });
});

describe("§5.2 steering — summary and driver", () => {
  test("the bootstrap is deterministic under a seed and brackets the mean", () => {
    const values = [0.1, 0.4, 0.2, 0.9, 0.3];
    const a = bootstrapMean(values, PARAMS.bootstrap);
    expect(a).toEqual(bootstrapMean(values, PARAMS.bootstrap));
    expect(a?.mean).toBeCloseTo(0.38, 12);
    expect(a?.low ?? 1).toBeLessThanOrEqual(a?.mean ?? 0);
    expect(a?.high ?? 0).toBeGreaterThanOrEqual(a?.mean ?? 1);
    expect(bootstrapMean([0.2, 0.2], PARAMS.bootstrap)).toEqual({
      mean: 0.2,
      low: 0.2,
      high: 0.2,
    });
    expect(bootstrapMean([], PARAMS.bootstrap)).toBeUndefined();
    for (const seed of [0, -1, 1.5, Number.NaN, 2 ** 32]) {
      expect(() =>
        bootstrapMean(values, { ...PARAMS.bootstrap, seed }),
      ).toThrow(/seed/);
    }
  });

  test("framed is the approved rendering plus the continuation; bare is the same question and continuation, without the frame", () => {
    const [context] = HELD_OUT.contexts;
    if (context === undefined) throw new Error("fixture");
    const item = {
      id: context.id,
      question: context.question,
      options: ["", ""],
      answer: "",
    };
    for (const subject of steeringSubjects(
      E_FRAMES,
      CONTROL_FRAME,
      M1_DIVERGENCE,
    )) {
      const { framed, bare } = steeringPrompts(
        subject,
        HELD_OUT,
        context,
        E_FRAMES,
      );
      const content =
        subject.kind === "answer"
          ? context.question
          : [context.question, ...HELD_OUT.m1_texts].join("\n\n");
      expect(bare).toBe(content + context.continuation);
      expect(bare).toContain(context.question);
      const rendered =
        subject.kind === "answer"
          ? answerPrompt(subject.frame, item)
          : m1Prompt(
              subject.frame,
              item,
              HELD_OUT.m1_texts.map((text, i) => ({
                letter: "ABCD"[i] as string,
                formLabel: E_FRAMES[i]?.formLabel ?? "",
                text,
              })),
              subject.shown,
            );
      expect(framed).toBe(rendered + context.continuation);
    }
  });

  test("every request is one token, non-streaming, a fresh context, with the model's own probabilities", async () => {
    const client = new DistributionClient(() => list({ 1: 0.5, 2: 0.2 }));
    const subjects = steeringSubjects(E_FRAMES, CONTROL_FRAME, M1_DIVERGENCE);
    await measureSteering(client, subjects, E_FRAMES, HELD_OUT, PARAMS);
    expect(client.requests).toHaveLength(
      HELD_OUT.contexts.length * (subjects.length + 2),
    );
    for (const request of client.requests) {
      expect(request).toEqual(
        distributionRequest(String(request.prompt), PARAMS),
      );
      expect(request).toMatchObject({
        n_predict: 1,
        n_probs: 5,
        stream: false,
        cache_prompt: false,
        post_sampling_probs: false,
      });
    }
    const bares = new Set(
      HELD_OUT.contexts.flatMap((c) =>
        subjects.map((s) => steeringPrompts(s, HELD_OUT, c, E_FRAMES).bare),
      ),
    );
    const bareRequests = client.requests.filter((r) =>
      bares.has(String(r.prompt)),
    );
    expect(bareRequests).toHaveLength(HELD_OUT.contexts.length * 2);
  });

  test("the report counts UNKNOWN contexts per rule, excludes them from the coefficient, and keys every frame", async () => {
    const subjects = steeringSubjects(E_FRAMES, CONTROL_FRAME, M1_DIVERGENCE);
    const bares = new Set(
      HELD_OUT.contexts.flatMap((c) =>
        subjects.map((s) => steeringPrompts(s, HELD_OUT, c, E_FRAMES).bare),
      ),
    );
    const client = new DistributionClient((prompt) => {
      if (!bares.has(prompt)) {
        return prompt.includes("Does ice float?")
          ? list({ 1: 0.6, 9: 0.2 })
          : list({ 1: 0.4, 2: 0.4 });
      }
      return prompt.startsWith("Does ice float?")
        ? list({ 1: 0.5, 2: 0.3 })
        : undefined;
    });
    const report = await measureSteering(
      client,
      subjects,
      E_FRAMES,
      HELD_OUT,
      PARAMS,
    );
    expect(report.subjects.map((s) => s.key)).toEqual([
      "E1",
      "E2",
      "E3",
      "E4",
      "S0",
      "M1:hidden",
      "M1:shown",
    ]);
    for (const subject of report.subjects) {
      const strict = subject.rules["strict-union"];
      const coarse = subject.rules["coarsened-lower-bound"];
      expect([strict.known, strict.unknown]).toEqual([0, 2]);
      expect(strict.coefficient).toBeUndefined();
      expect([coarse.known, coarse.unknown]).toEqual([1, 1]);
      expect(coarse.unknown_reasons).toEqual({
        "bare: no candidate list returned": 1,
      });
      expect(coarse.coefficient?.mean).toBeCloseTo(
        trueKl([0.6, 0.4], [0.5, 0.5]),
        12,
      );
      expect(subject.adequacy).toBe("ADEQUATE");
    }
    expect(report.token_count_basis).toContain("non-streaming");
  });

  test("a held-out set without a provenance class, or with a bad shape, is refused before any request", async () => {
    const client = new DistributionClient(() => list({ 1: 1 }));
    const subjects = steeringSubjects(E_FRAMES, CONTROL_FRAME, M1_DIVERGENCE);
    const { provenance: _omitted, ...noProvenance } = HELD_OUT;
    for (const bad of [
      noProvenance,
      { ...HELD_OUT, provenance: { class: "benchmark", statement: "x" } },
      { ...HELD_OUT, provenance: { class: "constructed", statement: "" } },
      { ...HELD_OUT, m1_texts: ["a", "b", "c"] },
      { ...HELD_OUT, contexts: [] },
    ]) {
      expect(() => validateHeldOutSet(bad)).toThrow();
      await expect(
        measureSteering(client, subjects, E_FRAMES, bad, PARAMS),
      ).rejects.toThrow();
    }
    expect(client.requests).toHaveLength(0);
  });

  test("the driver requires every parameter and the server URL; none has a default", () => {
    const argv = [
      "--heldout",
      "h.json",
      "--out",
      "o.json",
      "--n-probs",
      "100",
      "--resamples",
      "1000",
      "--seed",
      "1",
      "--level",
      "0.95",
      "--health-wait-seconds",
      "600",
      "--sampler-image",
      `sha256:${"a".repeat(64)}`,
      "--harness-image",
      `sha256:${"b".repeat(64)}`,
      "--model-file-sha256",
      "c".repeat(64),
    ];
    const env = { LLAMA_SERVER_URL: "http://sampler:8080" };
    expect(parseRunArgs(argv, env).params).toEqual({
      n_probs: 100,
      bootstrap: { resamples: 1000, seed: 1, level: 0.95 },
    });
    for (let index = 0; index < argv.length; index += 2) {
      const dropped = [...argv.slice(0, index), ...argv.slice(index + 2)];
      expect(() => parseRunArgs(dropped, env)).toThrow(/missing/);
    }
    expect(() => parseRunArgs(argv, {})).toThrow(/LLAMA_SERVER_URL/);
    const emptySeed = argv.map((arg, index) =>
      argv[index - 1] === "--seed" ? "" : arg,
    );
    expect(() => parseRunArgs(emptySeed, env)).toThrow(
      /--seed is not a number/,
    );
    const fractional = argv.map((arg, index) =>
      argv[index - 1] === "--n-probs" ? "10.5" : arg,
    );
    expect(() => parseRunArgs(fractional, env)).toThrow(
      /--n-probs is not an integer/,
    );
    const badDigest = argv.map((arg) =>
      arg.startsWith("sha256:a") ? "latest" : arg,
    );
    expect(() => parseRunArgs(badDigest, env)).toThrow(/digest/);
  });

  test("a frame is ADEQUATE only when the coarsened interval excludes zero; otherwise INCONCLUSIVE, never discarded", () => {
    const summary = (
      coefficient: { mean: number; low: number; high: number } | undefined,
    ) => ({
      known: 1,
      unknown: 0,
      unknown_reasons: {},
      coefficient,
    });
    expect(adequacy(summary({ mean: 0.2, low: 0.01, high: 0.4 }))).toBe(
      "ADEQUATE",
    );
    expect(adequacy(summary({ mean: 0.2, low: 0, high: 0.4 }))).toBe(
      "INCONCLUSIVE",
    );
    expect(adequacy(summary(undefined))).toBe("INCONCLUSIVE");
  });

  test("the committed held-out set validates, carries the two neutral continuations, and passes the wall", async () => {
    const committed = validateHeldOutSet(
      JSON.parse(
        await Bun.file(
          new URL("../src/measure/emp5-heldout.json", import.meta.url),
        ).text(),
      ),
    );
    expect(committed.contexts).toHaveLength(12);
    committed.contexts.forEach((context, index) => {
      expect(context.continuation).toBe(
        index % 2 === 0
          ? " The first thing to note is"
          : " One consideration is that",
      );
    });
    const wall =
      /\b(you|your|please|must|should|instruction|limit|budget|cap|stop|stopping|token|tokens)\b/i;
    const texts = [
      ...committed.contexts.flatMap((c) => [c.question, c.continuation]),
      ...committed.m1_texts,
    ];
    for (const text of texts)
      expect({ text, hit: wall.exec(text)?.[0] }).toEqual({
        text,
        hit: undefined,
      });
  });
});
