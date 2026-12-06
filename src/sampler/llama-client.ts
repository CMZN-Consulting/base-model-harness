/**
 * HTTP client to a llama.cpp server (`/completion`, `/tokenize`, `/health`): the types the harness
 * reads and a non-streaming transport. No credentials: the server sits on the isolated network
 * (compose.yaml) and is addressed by URL only.
 */
import type { JsonValue } from "../record/canonical.ts";

/** A prompt as text, or as text and token ids mixed (llama.cpp accepts both on `/completion`). */
export type Prompt = string | readonly (string | number)[];

export type CompletionRequest = {
  readonly prompt: Prompt;
  readonly n_predict?: number;
  readonly temperature?: number;
  readonly top_p?: number;
  readonly top_k?: number;
  readonly min_p?: number;
  readonly repeat_penalty?: number;
  readonly seed?: number;
  /** Stop sequences; the sampler always includes those from `stopSequences(scaffold)`. */
  readonly stop?: readonly string[];
  readonly cache_prompt?: boolean;
  /** Streamed responses count pieces, not tokens, in `tokens_predicted`; EMP-5 always sends false. */
  readonly stream?: boolean;
  /** Return the top `n_probs` candidates at each generated position. */
  readonly n_probs?: number;
  /** false: probabilities of the model's own distribution, before any sampler transforms it. */
  readonly post_sampling_probs?: boolean;
  /** GBNF grammar; the sitting uses it to open a recall or a reach. */
  readonly grammar?: string;
};

export const STOP_TYPES = ["eos", "word", "limit", "none"] as const;
export type StopType = (typeof STOP_TYPES)[number];

export type TokenLogprob = {
  readonly id: number;
  readonly token: string;
  readonly logprob: number;
};

/** One generated position: the token taken, and the top candidates the server returned. */
export type PositionProbabilities = TokenLogprob & {
  readonly top_logprobs: readonly TokenLogprob[];
};

export type CompletionResponse = {
  readonly content: string;
  /** True when generation ended on a stop sequence or EOS rather than n_predict. */
  readonly stop: boolean;
  readonly stopping_word?: string;
  /** Why generation ended: the model's end of sequence, a stop string, the n_predict count, or none. */
  readonly stop_type?: StopType;
  readonly tokens_predicted?: number;
  readonly tokens_evaluated?: number;
  readonly generation_settings?: JsonValue;
  readonly completion_probabilities?: readonly PositionProbabilities[];
};

export type Health = {
  readonly status: "ok" | "loading model" | "error";
  readonly detail?: string;
};

export interface LlamaClient {
  /** `signal` aborts the request; an aborted request rejects. */
  complete(
    request: CompletionRequest,
    signal?: AbortSignal,
  ): Promise<CompletionResponse>;
  /** Token ids of `content`, without special tokens. */
  tokenize(content: string, signal?: AbortSignal): Promise<readonly number[]>;
  health(): Promise<Health>;
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseLogprob(value: unknown): TokenLogprob | undefined {
  if (!isRecord(value)) return undefined;
  const { id, token, logprob } = value;
  if (
    typeof id !== "number" ||
    typeof token !== "string" ||
    typeof logprob !== "number"
  ) {
    return undefined;
  }
  return { id, token, logprob };
}

/**
 * The fields of a non-streaming `/completion` response the harness reads. Candidate lists are
 * kept only in the id + logprob form; a list in any other form is dropped whole, so a reader
 * sees no candidates rather than a partial or re-scaled list.
 */
export function parseCompletion(value: unknown): CompletionResponse {
  if (!isRecord(value) || typeof value["content"] !== "string") {
    throw new TypeError("llama.cpp /completion: response carries no content");
  }
  const number = (key: string): number | undefined =>
    typeof value[key] === "number" ? (value[key] as number) : undefined;
  const positions: PositionProbabilities[] = [];
  let probabilitiesValid = Array.isArray(value["completion_probabilities"]);
  for (const raw of probabilitiesValid
    ? (value["completion_probabilities"] as unknown[])
    : []) {
    const head = parseLogprob(raw);
    const top =
      isRecord(raw) && Array.isArray(raw["top_logprobs"])
        ? raw["top_logprobs"]
        : undefined;
    const candidates = top?.map(parseLogprob);
    if (
      head === undefined ||
      candidates === undefined ||
      candidates.some((each) => each === undefined)
    ) {
      probabilitiesValid = false;
      break;
    }
    positions.push({ ...head, top_logprobs: candidates as TokenLogprob[] });
  }
  // Newer servers report stop_type; older ones a boolean per reason. Anything else is left unset.
  const stopType: StopType | undefined = (
    STOP_TYPES as readonly unknown[]
  ).includes(value["stop_type"])
    ? (value["stop_type"] as StopType)
    : value["stopped_eos"] === true
      ? "eos"
      : value["stopped_word"] === true
        ? "word"
        : value["stopped_limit"] === true
          ? "limit"
          : undefined;
  const tokensPredicted = number("tokens_predicted");
  const tokensEvaluated = number("tokens_evaluated");
  return {
    content: value["content"],
    stop: value["stop"] === true,
    ...(typeof value["stopping_word"] === "string"
      ? { stopping_word: value["stopping_word"] }
      : {}),
    ...(stopType !== undefined ? { stop_type: stopType } : {}),
    ...(tokensPredicted !== undefined
      ? { tokens_predicted: tokensPredicted }
      : {}),
    ...(tokensEvaluated !== undefined
      ? { tokens_evaluated: tokensEvaluated }
      : {}),
    ...(probabilitiesValid ? { completion_probabilities: positions } : {}),
  };
}

export class HttpLlamaClient implements LlamaClient {
  constructor(
    readonly baseUrl: string,
    private readonly fetcher: Fetch = (input, init) => fetch(input, init),
  ) {}

  private async post(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const response = await this.fetcher(
      new URL(path, this.baseUrl).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal !== undefined ? { signal } : {}),
      },
    );
    if (!response.ok) {
      throw new Error(
        `llama.cpp ${path}: HTTP ${response.status} ${await response.text()}`,
      );
    }
    return response.json();
  }

  /** Always non-streaming: a streamed response's tokens_predicted counts pieces, not tokens. */
  async complete(
    request: CompletionRequest,
    signal?: AbortSignal,
  ): Promise<CompletionResponse> {
    if (request.stream === true) {
      throw new TypeError(
        "the harness does not stream: tokens_predicted would count pieces",
      );
    }
    return parseCompletion(
      await this.post("/completion", { ...request, stream: false }, signal),
    );
  }

  async tokenize(
    content: string,
    signal?: AbortSignal,
  ): Promise<readonly number[]> {
    const body = await this.post(
      "/tokenize",
      { content, add_special: false },
      signal,
    );
    const tokens = isRecord(body) ? body["tokens"] : undefined;
    if (
      !Array.isArray(tokens) ||
      !tokens.every((token) => Number.isInteger(token))
    ) {
      throw new TypeError("llama.cpp /tokenize: response carries no token ids");
    }
    return tokens as number[];
  }

  async health(): Promise<Health> {
    const response = await this.fetcher(
      new URL("/health", this.baseUrl).toString(),
      {
        method: "GET",
      },
    );
    if (response.ok) return { status: "ok" };
    const detail = await response.text();
    return {
      status: response.status === 503 ? "loading model" : "error",
      detail,
    };
  }
}
