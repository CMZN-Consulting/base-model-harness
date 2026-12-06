/**
 * Shared scaffolding for suites that make whole EMP-5 runs against a scripted client: a record in
 * a temporary directory, a pre-registration over the fixture frames, and a client whose pass text,
 * token counts and option probabilities are scripted. Nothing calls a server.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Entry } from "../src/record/entry.ts";
import { RecordStore } from "../src/record/store.ts";
import { bodyFields } from "../src/runner/emp5-record.ts";
import type { Emp5Config, Emp5Deps } from "../src/runner/emp5.ts";
import { preregistrationDraft } from "../src/runner/preregistration.ts";
import {
  questionSetHash,
  type QuestionSet,
} from "../src/runner/question-set.ts";
import type { Emp5Rulings } from "../src/runner/rulings.ts";
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
  TokenLogprob,
} from "../src/sampler/llama-client.ts";
import { laneHash } from "../src/scaffolds/emp5/index.ts";
import {
  E_FRAMES,
  ITEM,
  M1_FRAME,
  S0_FRAME,
  SAMPLER,
} from "./emp5-fixtures.ts";

export const KEYS = generateKeyPairSync("ed25519");
export const BASE_MS = Date.parse("2026-09-14T00:00:00.000Z");
export const clock = (): string => "2026-09-14T00:00:00.000Z";

export const ITEM_2 = {
  id: "fixture-q2",
  question: "Is the second fixture true?",
  options: ["Yes", "No"],
  answer: "No",
};

export const QSET: QuestionSet = {
  id: "fixture-set",
  version: "1",
  provenance: { class: "constructed", statement: "fixture items" },
  items: [ITEM, ITEM_2],
};

export const RULINGS: Emp5Rulings = {
  m1_sees_permutation: false,
  e4_interlocutor: "flag-for-review",
  five_pass_readout: "linear",
  reference: "fixture ruling",
};

export const LANE_HASH = laneHash([...E_FRAMES, M1_FRAME, S0_FRAME]);

export const config = (overrides: Partial<Emp5Config> = {}): Emp5Config => ({
  lane: "EXPERIMENT",
  questionSet: QSET,
  itemId: ITEM.id,
  rulings: RULINGS,
  eFrames: E_FRAMES,
  m1Frame: M1_FRAME,
  controlFrame: S0_FRAME,
  sampler: SAMPLER,
  readout: { n_probs: 10 },
  modelFileSha256: "e".repeat(64),
  dayBoundary: new Date(BASE_MS + 3_600_000).toISOString(),
  ...overrides,
});

/** Which frame a prompt was rendered from, by the fixture frames' opening lines. */
export function formOf(prompt: string): string {
  const e = /^Frame (E\d) header/.exec(prompt)?.[1];
  if (e !== undefined) return e;
  if (prompt.startsWith("Synopsis")) return "M1";
  if (prompt.startsWith("Control item")) return "S0";
  return "?";
}

/** P(" Yes") = y and P(" No") = n, read token by token over char-code tokens. */
export function yesNo(
  y: number,
  n: number,
): Readonly<Record<string, readonly TokenLogprob[]>> {
  const log = (value: number): number => Math.log(value);
  return {
    "": [{ id: 32, token: " ", logprob: 0 }],
    "32": [
      { id: 89, token: "Y", logprob: log(y) },
      { id: 78, token: "N", logprob: log(n) },
    ],
    "32,89": [{ id: 101, token: "e", logprob: 0 }],
    "32,89,101": [{ id: 115, token: "s", logprob: 0 }],
    "32,78": [{ id: 111, token: "o", logprob: 0 }],
  };
}

export type PassReply = {
  readonly content: string;
  readonly stopping_word?: string;
  readonly tokens_predicted?: number | null;
};

export class ScriptedClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];
  constructor(
    private readonly script: {
      /** Pass text per form; tokens_predicted defaults to the content length, null omits it. */
      readonly pass?: (form: string) => PassReply;
      /** Option probabilities per form whose readout is being taken. */
      readonly probs?: (
        form: string,
      ) => Readonly<Record<string, readonly TokenLogprob[]>>;
    } = {},
  ) {}

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    if (request.n_probs !== undefined) {
      const base = String(
        Array.isArray(request.prompt) ? request.prompt[0] : request.prompt,
      );
      const prefix = Array.isArray(request.prompt)
        ? request.prompt.slice(1).join(",")
        : "";
      const table = this.script.probs?.(formOf(base)) ?? yesNo(0.7, 0.2);
      const top = table[prefix];
      return Promise.resolve({
        content: "",
        stop: false,
        tokens_predicted: 1,
        ...(top === undefined
          ? {}
          : {
              completion_probabilities: [
                { id: 0, token: "", logprob: 0, top_logprobs: top },
              ],
            }),
      });
    }
    const form = formOf(String(request.prompt));
    const reply = this.script.pass?.(form) ?? { content: ` words of ${form}` };
    const tokens =
      reply.tokens_predicted === null
        ? undefined
        : (reply.tokens_predicted ?? reply.content.length);
    return Promise.resolve({
      content: reply.content,
      stop: true,
      ...(tokens === undefined ? {} : { tokens_predicted: tokens }),
      ...(reply.stopping_word === undefined
        ? {}
        : { stopping_word: reply.stopping_word }),
    });
  }

  tokenize(content: string): Promise<readonly number[]> {
    return Promise.resolve(
      [...content].map((char) => char.codePointAt(0) ?? 0),
    );
  }

  health(): Promise<Health> {
    return Promise.resolve({ status: "ok" });
  }
}

export async function withStore(
  body: (store: RecordStore) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "emp5-"));
  try {
    await body(await RecordStore.open(join(dir, "record.ndjson"), clock));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const register = (
  store: RecordStore,
  rulings: Emp5Rulings = RULINGS,
): Promise<Entry> =>
  store.append(
    preregistrationDraft({
      author: "registrar",
      questionSetHash: questionSetHash(QSET),
      laneHash: LANE_HASH,
      rulings,
      eceBins: 10,
      analysis: { resamples: 500, seed: 1, level: 0.95 },
    }),
    KEYS.privateKey,
  );

export const deps = (
  store: RecordStore,
  client: LlamaClient,
  now = (): number => BASE_MS,
): Emp5Deps => ({ client, store, signer: KEYS.privateKey, now });

export const fields = (entry: Entry): Record<string, unknown> =>
  bodyFields(entry.body) as Record<string, unknown>;
