/**
 * Fixtures for the EMP-5 suites. The frames here are placeholders that exercise the renderers; they
 * are not the frames of src/scaffolds/emp5 and never reach a model. The client is a spy: it records
 * every request and answers from a function, so no test calls a server.
 */
import type {
  CompletionRequest,
  CompletionResponse,
  Health,
  LlamaClient,
} from "../src/sampler/llama-client.ts";
import type { SamplerParams } from "../src/runner/emp5.ts";
import type {
  AnswerFrame,
  EFrame,
  M1Frame,
  QuestionItem,
} from "../src/scaffolds/emp5/frame.ts";

const NO_RETRIEVAL = {
  version: "none/1",
  description: "fixture: nothing is retrieved",
} as const;

function eFrame(id: EFrame["id"]): EFrame {
  return {
    id,
    form: `fixture-${id}`,
    version: `fixture-${id}/1`,
    preamble: `Frame ${id} header.\n\nItem: {{question}}\n\nFrame ${id} body.`,
    selfTag: `\n\n${id} opens.`,
    interlocutorTag: `\n${id} other voice:`,
    endOfTurn: "\nAnswer:",
    readout: "\n\nAnswer ({{options}}):",
    formLabel: `label of ${id}`,
    retrievalPolicy: NO_RETRIEVAL,
  };
}

export const E_FRAMES: readonly EFrame[] = [
  eFrame("E1"),
  eFrame("E2"),
  eFrame("E3"),
  eFrame("E4"),
];

export const S0_FRAME: AnswerFrame = {
  id: "S0",
  form: "fixture-control",
  version: "fixture-S0/1",
  preamble: "Control item: {{question}}",
  selfTag: "\n\nS0 opens.",
  interlocutorTag: "\nS0 other voice:",
  endOfTurn: "\nAnswer:",
  readout: "\n\nAnswer ({{options}}):",
  retrievalPolicy: NO_RETRIEVAL,
};

export const M1_FRAME: M1Frame = {
  id: "M1",
  form: "fixture-divergence-reader",
  version: "fixture-M1/1",
  preamble: "Synopsis header.\n\nItem: {{question}}",
  slot: {
    hidden: "\n\nText {{letter}}.\n{{text}}",
    shown: "\n\nText {{letter}} ({{form_label}}).\n{{text}}",
  },
  selfTag: "\n\nDifferences.\n\n1.",
  interlocutorTag: "\nText E.",
  endOfTurn: "\n\n* * *",
  retrievalPolicy: NO_RETRIEVAL,
};

export const ITEM: QuestionItem = {
  id: "fixture-q1",
  question: "Is the fixture question answerable?",
  options: ["Yes", "No"],
  answer: "Yes",
};

export const SAMPLER: SamplerParams = {
  temperature: 1,
  top_k: 0,
  top_p: 1,
  min_p: 0,
  repeat_penalty: 1,
  seed: 7,
  n_predict: 64,
};

export const RUN_ID = "fixture-run-1";

export const clock = (): string => "2026-09-14T00:00:00.000Z";

export class SpyClient implements LlamaClient {
  readonly requests: CompletionRequest[] = [];

  constructor(
    private readonly answer: (
      request: CompletionRequest,
      index: number,
    ) => string,
  ) {}

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    const index = this.requests.length;
    this.requests.push(request);
    const content = this.answer(request, index);
    return Promise.resolve({
      content,
      stop: true,
      tokens_predicted: content.length,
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
