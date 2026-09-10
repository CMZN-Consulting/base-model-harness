/**
 * Dead drop export — interface. Two things cross the drop outward, and both are data:
 *   - proposals that passed the validator (variation only, invariant I9);
 *   - the portable individual — the full NDJSON plus the anchor list (RECORD_FORMAT §5,
 *     Promise line 1: "you can export it and leave with it").
 * Nothing crosses inward as a command.
 */
import type { AnchorRecord } from "../anchor/cardano-metadata.ts";
import type { Entry } from "../record/entry.ts";
import type { Proposal } from "./proposal.ts";

export type PortableIndividual = {
  readonly record: readonly Entry[];
  readonly anchors: readonly AnchorRecord[];
};

export interface DeadDropExporter {
  /** Leave a validated proposal at the drop. */
  drop(proposal: Proposal): Promise<void>;
  /** Produce the portable individual. */
  exportIndividual(): Promise<PortableIndividual>;
}
