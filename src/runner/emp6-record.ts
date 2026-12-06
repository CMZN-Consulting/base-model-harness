/**
 * The single write path of EMP-6: every entry is stamped with the EMP-6 lane (X6 as in EMP-5),
 * checked against the shapes EMP-6 writes, signed, and appended. EMP-6 departs from EMP-5 X7 by
 * design (spec EMP6 §D.5, §J.3, §K.2): it writes `consolidation` entries (MM's edits and dumps)
 * and `recall` entries (Reach: named recall of what the record already holds).
 */
import type { KeyObject } from "node:crypto";
import type { Entry, EntryDraft, EntryKind, Hash } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import { bodyFields, LANE } from "./emp5-record.ts";
import { Emp5Refusal } from "./refusal.ts";

export const EMP6 = "EMP-6";
export const EMP6_KINDS: readonly EntryKind[] = [
  "experiment",
  "consolidation",
  "turn",
  "stop",
  "recall",
];

/** The experiment-entry types EMP-6 writes, and the provenance each must carry. */
export const EXPERIMENT_TYPES: Readonly<Record<string, readonly string[]>> = {
  RUN: ["DERIVED"],
  HEADER_VERSION: ["SELF", "EXTERNAL_RECORD"],
  INTERFACE_VERSION: ["SELF"],
  HEADER_REFUSAL: ["SELF"],
  HEADER_DECISION: ["SELF"],
  HISTORY_REFUSAL: ["SELF"],
  FRAME_TEST: ["SELF"],
  /** An annotation of earlier entries, by addition only: DERIVED from what it annotates (2026-09-18). */
  ANNOTATION: ["DERIVED"],
  /** The harness's answer under a tool line on the page (work:, recreation:); DERIVED from the RUN. */
  TOOL_RETURN: ["DERIVED"],
};

export function assertEmp6Draft(draft: EntryDraft): void {
  const refuse = (rule: string, reason: string): never => {
    throw new Emp5Refusal(rule, reason);
  };
  if (!EMP6_KINDS.includes(draft.kind))
    refuse("X7", `EMP-6 writes no ${draft.kind} entry`);
  const body = bodyFields(draft.body);
  if (body?.["experiment"] !== EMP6)
    refuse("X7", "every EMP-6 entry is an EMP-6 entry");
  const fields = body as NonNullable<typeof body>;
  for (const key of ["ledger", "lane"]) {
    if (fields[key] !== undefined && fields[key] !== LANE)
      refuse("X6", `${key} is not EXPERIMENT`);
  }
  if (draft.kind === "turn") {
    const cls = fields["class"];
    const ok =
      (cls === "SELF: normal-mode" &&
        (draft.provenance === "SELF" || draft.provenance === "DERIVED")) ||
      ([
        "SELF: scaffold-framed",
        "SELF: imagined",
        "SELF: keep",
        "SELF: unkeep",
      ].includes(String(cls)) &&
        draft.provenance === "SELF") ||
      // A sitting's joined block: the writer's passes as the harness framed them on the page.
      (cls === "SELF: joined" && draft.provenance === "DERIVED");
    if (!ok)
      refuse(
        "X4",
        `EMP-6 writes no ${draft.provenance} turn of class ${String(cls)}`,
      );
  }
  if (
    draft.kind === "stop" &&
    (draft.provenance !== "SELF" ||
      !["sleep", "cap"].includes(String(fields["class"])))
  ) {
    refuse("X4", "EMP-6 writes only SELF sleep and cap stops");
  }
  if (draft.kind === "consolidation" && draft.provenance !== "DERIVED") {
    refuse("X4", "an MM consolidation is DERIVED");
  }
  if (draft.kind === "recall" && draft.provenance !== "DERIVED") {
    refuse("X4", "a recall is DERIVED");
  }
  if (draft.kind === "experiment") {
    const allowed = EXPERIMENT_TYPES[String(fields["type"])];
    if (allowed === undefined || !allowed.includes(draft.provenance)) {
      refuse(
        "X4",
        `EMP-6 writes no ${draft.provenance} experiment entry of type ${String(fields["type"])}`,
      );
    }
  }
}

export class Emp6Writer {
  constructor(
    private readonly store: RecordStore,
    private readonly signer: KeyObject,
    readonly laneHash: Hash,
  ) {}

  entries(): readonly Entry[] {
    return this.store.entries();
  }

  async append(draft: EntryDraft): Promise<Entry> {
    const body = bodyFields(draft.body);
    if (body === undefined)
      throw new Emp5Refusal("X7", "every EMP-6 entry is an EMP-6 entry");
    if (
      body["lane_hash"] !== undefined &&
      body["lane_hash"] !== this.laneHash
    ) {
      throw new Emp5Refusal(
        "X6",
        "the draft names another lane's scaffold hash",
      );
    }
    const stamped: EntryDraft = {
      ...draft,
      body: { ...body, lane: body["lane"] ?? LANE, lane_hash: this.laneHash },
    };
    assertEmp6Draft(stamped);
    return this.store.append(stamped, this.signer);
  }
}
