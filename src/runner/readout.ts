/**
 * The confidence readout: after a pass's kept text and the frame's readout suffix, the probability
 * the Model gives to each of the item's options as the next text.
 *
 * Each option is read as " " + option (the suffix ends in a colon, so an answer follows a space),
 * tokenized, and scored token by token: P(option) = Π_k P(token_k | prompt, token_<k), where
 * position k is a one-token completion over the prompt with the option's first k token ids
 * appended as ids, so no re-tokenization happens at the boundary. Probabilities are the model's
 * own distribution (post_sampling_probs false), from the top n_probs candidates the server returns.
 *
 * Every request passes through the caller's guard before it is sent.
 *
 * UNKNOWN: when any option's token at any position is not among the returned candidates, the
 * readout for the whole item is UNKNOWN. Its probability is below the smallest listed one but is
 * not known, so it is neither imputed as 0 nor renormalised away; the readout records which
 * option, which position and which token id were missing. The same holds when no candidates come
 * back at all, or when the listed probabilities are not a sub-distribution.
 */
import type {
  CompletionRequest,
  LlamaClient,
  Prompt,
} from "../sampler/llama-client.ts";
import { Emp5Refusal } from "./refusal.ts";

export type ReadoutParams = {
  /** Candidates requested per position. No default. */
  readonly n_probs: number;
};

export type KnownReadout = {
  readonly status: "known";
  /** P(option) as read, unnormalised. */
  readonly probabilities: Readonly<Record<string, number>>;
  /** Σ P(option) over the declared options; the rest went to text that is not an option. */
  readonly option_mass: number;
};

export type UnknownReadout = {
  readonly status: "UNKNOWN";
  readonly reason: string;
  readonly option?: string;
  readonly position?: number;
  readonly token_id?: number;
};

export type Readout = KnownReadout | UnknownReadout;

export type ReadoutResult = {
  readonly readout: Readout;
  readonly option_tokens: Readonly<Record<string, readonly number[]>>;
  readonly requests: readonly CompletionRequest[];
};

const MASS_TOLERANCE = 1e-6;

export function readoutRequest(
  prompt: Prompt,
  params: ReadoutParams,
): CompletionRequest {
  return {
    prompt,
    n_predict: 1,
    n_probs: params.n_probs,
    post_sampling_probs: false,
    stream: false,
    cache_prompt: false,
  };
}

/** Called on every readout request before it is sent; throws to refuse it. */
export type RequestGuard = (request: CompletionRequest) => void;

export async function readOptions(
  client: LlamaClient,
  base: string,
  options: readonly string[],
  params: ReadoutParams,
  signal?: AbortSignal,
  guard: RequestGuard = () => {},
): Promise<ReadoutResult> {
  if (!Number.isInteger(params.n_probs) || params.n_probs < 1) {
    throw new Emp5Refusal("readout", "n_probs must be a positive integer");
  }
  const optionTokens: Record<string, readonly number[]> = {};
  for (const option of options) {
    const ids = await client.tokenize(` ${option}`, signal);
    if (ids.length === 0)
      throw new Emp5Refusal("readout", `option ${option} tokenizes to nothing`);
    optionTokens[option] = ids;
  }
  for (const option of options) {
    const ids = optionTokens[option] as readonly number[];
    for (const other of options) {
      const otherIds = optionTokens[other] as readonly number[];
      if (
        other !== option &&
        ids.every((id, index) => otherIds[index] === id)
      ) {
        // P(option) would include every continuation into the other option: not disjoint.
        throw new Emp5Refusal(
          "readout",
          `option ${option} is a token prefix of option ${other}`,
        );
      }
    }
  }
  const requests: CompletionRequest[] = [];
  // One request per distinct prefix: options that share leading tokens share positions.
  const positions = new Map<
    string,
    readonly { id: number; logprob: number }[] | undefined
  >();
  const candidatesAfter = async (prefix: readonly number[]) => {
    const key = prefix.join(",");
    if (!positions.has(key)) {
      const request = readoutRequest(
        prefix.length === 0 ? base : [base, ...prefix],
        params,
      );
      guard(request);
      requests.push(request);
      const response = await client.complete(request, signal);
      positions.set(key, response.completion_probabilities?.[0]?.top_logprobs);
    }
    return positions.get(key);
  };

  const probabilities: Record<string, number> = {};
  const done = (readout: Readout): ReadoutResult => ({
    readout,
    option_tokens: optionTokens,
    requests,
  });
  for (const option of options) {
    const ids = optionTokens[option] as readonly number[];
    let probability = 1;
    for (let position = 0; position < ids.length; position += 1) {
      const candidates = await candidatesAfter(ids.slice(0, position));
      if (candidates === undefined || candidates.length === 0) {
        return done({
          status: "UNKNOWN",
          reason: "no candidates returned",
          option,
          position,
        });
      }
      const listed = candidates.reduce(
        (sum, candidate) => sum + Math.exp(candidate.logprob),
        0,
      );
      if (!Number.isFinite(listed) || listed > 1 + MASS_TOLERANCE) {
        return done({
          status: "UNKNOWN",
          reason: `the candidates at position ${position} sum to ${listed}, above one`,
          option,
          position,
        });
      }
      const tokenId = ids[position] as number;
      const hit = candidates.find((candidate) => candidate.id === tokenId);
      if (hit === undefined) {
        return done({
          status: "UNKNOWN",
          reason: "option token not among the returned candidates",
          option,
          position,
          token_id: tokenId,
        });
      }
      probability *= Math.exp(hit.logprob);
    }
    probabilities[option] = probability;
  }
  const mass = Object.values(probabilities).reduce(
    (sum, value) => sum + value,
    0,
  );
  if (!Number.isFinite(mass) || mass > 1 + MASS_TOLERANCE) {
    return done({
      status: "UNKNOWN",
      reason: `option probabilities sum to ${mass}, above one`,
    });
  }
  return done({ status: "known", probabilities, option_mass: mass });
}
