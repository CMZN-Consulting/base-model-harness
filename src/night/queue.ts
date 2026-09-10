/**
 * Night queue — interface. Questions the Model leaves for the night are stamped and queued; the
 * adapter carries them out and brings stamped answers back; both ends are recorded (`night_q`,
 * `night_a`). Nothing here has a cadence: the queue is drained when the host chooses.
 */
import { notImplemented } from "../errors.ts";
import type { Hash } from "../record/entry.ts";
import type { Stamped } from "./stamp.ts";

export type NightQuestion = {
  readonly id: string;
  readonly asked_at: string;
  readonly question: string;
  /** Hashes of the record entries the question arises from. */
  readonly context: readonly Hash[];
};

export type NightAnswer = {
  readonly question_id: string;
  readonly answered_at: string;
  readonly answer: string;
  /** Name of the answering model, as the adapter reports it. */
  readonly model: string;
};

export interface NightQueue {
  enqueue(question: NightQuestion): Promise<Stamped<NightQuestion>>;
  pending(): Promise<readonly Stamped<NightQuestion>[]>;
  /** Accepts an answer only if its stamp verifies and its question is pending. */
  settle(answer: Stamped<NightAnswer>): Promise<void>;
}

export class NightQueueStub implements NightQueue {
  enqueue(_question: NightQuestion): Promise<Stamped<NightQuestion>> {
    return notImplemented("night/queue.NightQueueStub.enqueue");
  }

  pending(): Promise<readonly Stamped<NightQuestion>[]> {
    return notImplemented("night/queue.NightQueueStub.pending");
  }

  settle(_answer: Stamped<NightAnswer>): Promise<void> {
    return notImplemented("night/queue.NightQueueStub.settle");
  }
}
