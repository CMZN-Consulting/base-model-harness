/**
 * Stop gate (invariant I5): stopping is an OR over human | classifier | self; resuming is an AND —
 * every source that stopped must release. A self-stop is unconditional: it takes effect on its
 * own and only the self can release it.
 *
 * Types and the two predicates that define the gate; the stateful gate is a stub.
 */
import { notImplemented } from "../errors.ts";

export const STOP_SOURCES = ["human", "classifier", "self"] as const;
export type StopSource = (typeof STOP_SOURCES)[number];

export type StopSignal = {
  readonly source: StopSource;
  readonly at: string;
  readonly reason: string;
};

export type ResumeSignal = {
  readonly source: StopSource;
  readonly at: string;
  /** The resume terms, recorded in the stop entry (I6). */
  readonly terms: string;
};

export type GateState = {
  readonly stopped: boolean;
  readonly active: readonly StopSignal[];
};

/** OR-gate: any active signal stops. */
export function isStopped(active: readonly StopSignal[]): boolean {
  return active.length > 0;
}

/** AND-gate: every source with an active stop has released it. Self releases only self. */
export function mayResume(
  active: readonly StopSignal[],
  releases: readonly ResumeSignal[],
): boolean {
  const released = new Set(releases.map((release) => release.source));
  return active.every((signal) => released.has(signal.source));
}

export interface StopGate {
  stop(signal: StopSignal): GateState;
  release(signal: ResumeSignal): GateState;
  state(): GateState;
}

export class StopGateStub implements StopGate {
  stop(_signal: StopSignal): GateState {
    return notImplemented("stop/gate.StopGateStub.stop");
  }

  release(_signal: ResumeSignal): GateState {
    return notImplemented("stop/gate.StopGateStub.release");
  }

  state(): GateState {
    return notImplemented("stop/gate.StopGateStub.state");
  }
}
