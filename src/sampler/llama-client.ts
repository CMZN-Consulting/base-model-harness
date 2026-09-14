/**
 * HTTP client interface to a llama.cpp server (`/completion`, `/health`). Types and a stub; the
 * transport is implemented after review. No credentials: the server sits on the isolated network
 * (compose.yaml) and is addressed by URL only.
 */
import { notImplemented } from "../errors.ts";
import type { JsonValue } from "../record/canonical.ts";

export type CompletionRequest = {
  readonly prompt: string;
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
};

export type CompletionResponse = {
  readonly content: string;
  /** True when generation ended on a stop sequence or EOS rather than n_predict. */
  readonly stop: boolean;
  readonly stopping_word?: string;
  readonly tokens_predicted?: number;
  readonly tokens_evaluated?: number;
  readonly generation_settings?: JsonValue;
};

export type Health = {
  readonly status: "ok" | "loading model" | "error";
  readonly detail?: string;
};

export interface LlamaClient {
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  health(): Promise<Health>;
}

export class HttpLlamaClient implements LlamaClient {
  constructor(readonly baseUrl: string) {}

  complete(_request: CompletionRequest): Promise<CompletionResponse> {
    return notImplemented("sampler/llama-client.HttpLlamaClient.complete");
  }

  health(): Promise<Health> {
    return notImplemented("sampler/llama-client.HttpLlamaClient.health");
  }
}
