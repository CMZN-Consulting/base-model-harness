/**
 * The single write path of an EMP-5 run, and the record-side invariants it enforces on every draft
 * before signing and appending it.
 *
 *   X4  Provenance classes. An E-pass (and S0) is SELF: scaffold-framed; M1 is DERIVED with class
 *       SELF: derived-over-self; an imagined tail is SELF: imagined; a RUN derives only from a
 *       pre-registration or an earlier RUN; a cap-stop is SELF. `retrievalPool` excludes M1 and
 *       everything derived from it, and `assertQuestionsFreeOfDerived` refuses a question set that
 *       carries M1 text — the two routes by which M1 output could reach a later E-pass.
 *   X6  Lane. Every entry the run writes is stamped lane EXPERIMENT with the lane's scaffold hash; a
 *       draft that names any other ledger line is refused.
 *   X7  No instruction channel. The writer appends only experiment, turn and stop entries — never a
 *       recall or a consolidation — and this module, like the runner, imports nothing from memory.
 */
import type { KeyObject } from "node:crypto";
import type { JsonValue } from "../record/canonical.ts";
import type { Entry, EntryDraft, EntryKind, Hash } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import { EXPERIMENT } from "./preregistration.ts";
import { Emp5Refusal } from "./refusal.ts";

export const CLASS_SCAFFOLD_FRAMED = "SELF: scaffold-framed";
export const CLASS_DERIVED_OVER_SELF = "SELF: derived-over-self";
export const CLASS_IMAGINED = "SELF: imagined";
export const CLASS_CAP = "cap";

/** The I7 ledger lines. EMP-5 bills to the third and only the third. */
export const LEDGER_LINES = ["DUTY", "RECREATION", "EXPERIMENT"] as const;
export const LANE = "EXPERIMENT";

export const EMP5_KINDS: readonly EntryKind[] = ["experiment", "turn", "stop"];

/** The minimum span of M1 text that, found in a question, refuses the set (X4). */
export const X4_SPAN_CHARS = 64;

type Fields = { readonly [key: string]: JsonValue | undefined };

/** The body of an entry or draft as an object, or undefined when it is not one. */
export function bodyFields(body: JsonValue): Fields | undefined {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Fields)
    : undefined;
}

export interface Emp5Record {
  entries(): readonly Entry[];
  append(draft: EntryDraft): Promise<Entry>;
}

const refuse = (rule: string, reason: string): never => {
  throw new Emp5Refusal(rule, reason);
};

/** X4, X6, X7 over one draft, against the record it is about to join. */
export function assertEmp5Draft(
  draft: EntryDraft,
  entries: readonly Entry[],
): void {
  if (!EMP5_KINDS.includes(draft.kind)) {
    refuse("X7", `an EMP-5 run writes no ${draft.kind} entry`);
  }
  const body = bodyFields(draft.body);
  if (body === undefined || body["experiment"] !== EXPERIMENT) {
    refuse("X7", "every EMP-5 entry is an EMP-5 entry");
  }
  const fields = body as Fields;
  for (const key of ["ledger", "lane"]) {
    if (fields[key] !== undefined && fields[key] !== LANE) {
      refuse("X6", `${key} ${String(fields[key])} is not the EXPERIMENT lane`);
    }
  }
  if ("duty" in fields || "recreation" in fields)
    refuse("X6", "EMP-5 bills to neither duty nor recreation");

  const cls = fields["class"];
  const pass = fields["pass"];
  const shape = `${draft.kind}/${draft.provenance}/${String(cls ?? fields["type"])}`;
  switch (draft.kind) {
    case "turn":
      if (cls === CLASS_SCAFFOLD_FRAMED) {
        if (draft.provenance !== "SELF")
          refuse("X4", `a scaffold-framed pass is SELF, not ${shape}`);
        if (!["E1", "E2", "E3", "E4", "S0"].includes(String(pass))) {
          refuse(
            "X4",
            `scaffold-framed is the class of E1–E4 and S0, not ${String(pass)}`,
          );
        }
      } else if (cls === CLASS_DERIVED_OVER_SELF) {
        if (draft.provenance !== "DERIVED" || pass !== "M1") {
          refuse(
            "X4",
            `derived-over-self is M1, DERIVED; got ${shape} pass ${String(pass)}`,
          );
        }
      } else if (cls === CLASS_IMAGINED) {
        if (draft.provenance !== "SELF")
          refuse("X4", `an imagined tail is SELF, not ${shape}`);
      } else {
        refuse("X4", `turn of unknown class ${String(cls)}`);
      }
      break;
    case "experiment": {
      if (fields["type"] !== "RUN" || draft.provenance !== "DERIVED") {
        refuse(
          "X4",
          `a run writes only DERIVED RUN experiment entries, not ${shape}`,
        );
      }
      const byHash = new Map(entries.map((entry) => [entry.hash, entry]));
      for (const ref of draft.derived_from ?? []) {
        const source = byHash.get(ref);
        const type =
          source === undefined ? undefined : bodyFields(source.body)?.["type"];
        if (
          source?.kind !== "experiment" ||
          (type !== "PREREGISTRATION" && type !== "RUN")
        ) {
          refuse(
            "X4",
            "a RUN derives only from a pre-registration or an earlier RUN",
          );
        }
        if (
          bodyFields(source?.body ?? null)?.["lane_hash"] !==
          fields["lane_hash"]
        ) {
          refuse(
            "X6",
            "a RUN's lane hash must be the lane hash of what it derives from",
          );
        }
      }
      break;
    }
    case "stop":
      if (cls !== CLASS_CAP || draft.provenance !== "SELF") {
        refuse("X4", `a run writes only SELF cap-stops, not ${shape}`);
      }
      break;
    default:
      refuse("X7", `an EMP-5 run writes no ${draft.kind} entry`);
  }
  if (draft.kind !== "experiment") {
    const runId = fields["run_id"];
    const run = entries.find(
      (entry) =>
        entry.kind === "experiment" &&
        bodyFields(entry.body)?.["type"] === "RUN" &&
        bodyFields(entry.body)?.["run_id"] === runId,
    );
    if (run === undefined)
      refuse("X6", `no RUN entry for run ${String(runId)}`);
    if (
      bodyFields((run as Entry).body)?.["lane_hash"] !== fields["lane_hash"]
    ) {
      refuse("X6", "an entry's lane hash must be its run's");
    }
  }
}

/** The run's writer: stamps the lane (X6), checks X4/X6/X7, signs, appends. */
export class Emp5Writer implements Emp5Record {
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
      return refuse("X7", "every EMP-5 entry is an EMP-5 entry");
    if (
      body["lane_hash"] !== undefined &&
      body["lane_hash"] !== this.laneHash
    ) {
      refuse("X6", "the draft names another lane's scaffold hash");
    }
    const stamped: EntryDraft = {
      ...draft,
      body: { ...body, lane: body["lane"] ?? LANE, lane_hash: this.laneHash },
    };
    assertEmp5Draft(stamped, this.store.entries());
    return this.store.append(stamped, this.signer);
  }
}

/**
 * The entries a later E-pass may ever be given as a source (X4): everything except M1's output and
 * whatever derives from it, however indirectly. EMP-5's own frames retrieve nothing at all
 * (emp5-none/1); this is the pool any retrieval over the record must draw from.
 */
export function retrievalPool(entries: readonly Entry[]): readonly Entry[] {
  const closed = new Set<Hash>();
  for (const entry of entries) {
    const body = bodyFields(entry.body);
    const derivedOverSelf = body?.["class"] === CLASS_DERIVED_OVER_SELF;
    // An imagined tail is SELF and cannot carry derived_from; it names its pass in of_pass.
    const ofClosed =
      typeof body?.["of_pass"] === "string" && closed.has(body["of_pass"]);
    const descends =
      ofClosed || (entry.derived_from ?? []).some((ref) => closed.has(ref));
    if (derivedOverSelf || descends) closed.add(entry.hash);
  }
  return entries.filter((entry) => !closed.has(entry.hash));
}

/**
 * X4: refuse questions that carry a span of X4_SPAN_CHARS or more of M1's own output. A span M1
 * copied from what it read — its run's question, the four E-pass texts, its frame's text — is not
 * M1's output and is not counted, so a synopsis that quotes the question does not refuse the set
 * the question came from.
 */
export function assertQuestionsFreeOfDerived(
  questions: readonly string[],
  entries: readonly Entry[],
  m1Frame: {
    readonly preamble: string;
    readonly slot: { readonly hidden: string; readonly shown: string };
    readonly selfTag: string;
  },
): void {
  // Everything the retrieval pool closes: M1 and what descends from it, its imagined tail included.
  const open = new Set(retrievalPool(entries).map((entry) => entry.hash));
  const derived = entries.filter((entry) => !open.has(entry.hash));
  for (const entry of derived) {
    const body = bodyFields(entry.body);
    const text = body?.["text"];
    if (typeof text !== "string" || text.length < X4_SPAN_CHARS) continue;
    const runId = body?.["run_id"];
    if (typeof runId !== "string") continue;
    const read = entries
      .filter(
        (other) =>
          bodyFields(other.body)?.["run_id"] === runId &&
          other.hash !== entry.hash,
      )
      .map((other) => {
        const fields = bodyFields(other.body);
        const pieces = [
          fields?.["question"],
          fields?.["class"] === CLASS_SCAFFOLD_FRAMED
            ? fields["text"]
            : undefined,
        ];
        return pieces
          .filter((piece): piece is string => typeof piece === "string")
          .join("\n");
      });
    const sources = [
      ...read,
      m1Frame.preamble,
      m1Frame.slot.hidden,
      m1Frame.slot.shown,
      m1Frame.selfTag,
    ].join("\n");
    for (let start = 0; start + X4_SPAN_CHARS <= text.length; start += 1) {
      const span = text.slice(start, start + X4_SPAN_CHARS);
      if (sources.includes(span)) continue;
      if (questions.some((question) => question.includes(span))) {
        refuse(
          "X4",
          `a question carries M1 output recorded at seq ${entry.seq}`,
        );
      }
    }
  }
}
