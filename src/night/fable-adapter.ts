/**
 * Night adapter — interface only. Carries a stamped question to an outside model and returns a
 * stamped answer. This module handles no API key and reads no environment, file or secret: the
 * credential for any outside model is the host's, held outside this repository and outside the
 * container (compose.yaml mounts none).
 */
import { notImplemented } from "../errors.ts";
import type { NightAnswer, NightQuestion } from "./queue.ts";
import type { Stamped } from "./stamp.ts";

export interface NightAdapter {
  /** Name reported in `NightAnswer.model`. */
  readonly name: string;
  ask(question: Stamped<NightQuestion>): Promise<Stamped<NightAnswer>>;
}

export class FableAdapterStub implements NightAdapter {
  readonly name = "fable";

  ask(_question: Stamped<NightQuestion>): Promise<Stamped<NightAnswer>> {
    return notImplemented("night/fable-adapter.FableAdapterStub.ask");
  }
}
