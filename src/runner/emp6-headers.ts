/**
 * EMP-6 private headers as an append-only time series in the record (spec EMP6 §E, §F, §I, §K).
 *
 *   R1  MM edits private headers only. A write to the interface header by anything but the
 *       director's hand is refused, and the refusal is recorded.
 *   R2  Every MM edit passes the word wall, or it is refused and the refusal recorded.
 *   R3  The series is append-only: a version is never edited or removed; deletions 0.
 *   R4  Only the director resets. A reset restores an earlier version, never new text; neither MM
 *       nor any score may reset or select. Every keep or correct decision is recorded.
 *   R5  Each reset carries one fact line, marked not written by the Model, with no reason.
 *   R6  A size bound per private header, stated explicitly as a number of bytes or "none".
 *   R8  A RUN records the interface header hash and the hash of each private header version used.
 */
import { canonicalize, sha256Hex } from "../record/canonical.ts";
import type { Entry, EntryDraft } from "../record/entry.ts";
import { wallHit } from "../scaffolds/wall.ts";
import { bodyFields, CLASS_DERIVED_OVER_SELF } from "./emp5-record.ts";
import { EMP6, type Emp6Writer } from "./emp6-record.ts";
import { Emp5Refusal } from "./refusal.ts";

import { MODES, type Mode } from "../scaffolds/emp6/modes.ts";
export { MODES, type Mode };

/** A private header: the text before the content, the cue after it, and the pass's interlocutor tag. */
export type PrivateHeader = {
  readonly mode: Mode;
  readonly head: string;
  readonly cue: string;
  readonly interlocutorTag: string;
};

export type HeaderVersion = {
  readonly mode: Mode;
  readonly version: number;
  readonly header: PrivateHeader;
  readonly hash: string;
  readonly entry: Entry;
};

export type SizeBound = { readonly bytes: number } | "none";

export type EditOutcome =
  | { readonly status: "accepted"; readonly version: HeaderVersion }
  | { readonly status: "unchanged" }
  | {
      readonly status: "refused";
      readonly rule: string;
      readonly reason: string;
      readonly entry: Entry;
    };

const DIRECTOR = "director";
const MM = "mm";
const SLOT = "{{question}}";

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;

export function headerHash(header: PrivateHeader): string {
  return sha256Hex(
    canonicalize({
      mode: header.mode,
      head: header.head,
      cue: header.cue,
      interlocutorTag: header.interlocutorTag,
    }),
  );
}

/** Split an approved EMP-5-shaped frame at its question slot: head, then content, then cue + self tag. */
export function derivePrivateHeader(
  mode: Mode,
  frame: {
    readonly id: string;
    readonly preamble: string;
    readonly selfTag: string;
    readonly interlocutorTag: string;
  },
): PrivateHeader {
  const parts = frame.preamble.split(SLOT);
  if (parts.length !== 2) {
    throw new TypeError(
      `frame ${frame.id} must carry exactly one question slot to split`,
    );
  }
  return {
    mode,
    head: parts[0] as string,
    cue: (parts[1] as string) + frame.selfTag,
    interlocutorTag: frame.interlocutorTag,
  };
}

/** R6: the bound must be stated — a positive integer number of bytes, or "none". */
export function validateSizeBound(value: unknown): SizeBound {
  if (value === "none") return "none";
  const bytes = (value as { readonly bytes?: unknown } | null)?.bytes;
  if (
    typeof value !== "object" ||
    value === null ||
    typeof bytes !== "number" ||
    !Number.isInteger(bytes) ||
    bytes < 1
  ) {
    throw new Emp5Refusal(
      "R6",
      'the header size bound must be stated: { bytes: n } or "none"',
    );
  }
  return { bytes };
}

function isHeaderVersion(entry: Entry, mode: Mode): boolean {
  const body = fieldsOf(entry);
  return (
    body["experiment"] === EMP6 &&
    body["type"] === "HEADER_VERSION" &&
    body["mode"] === mode
  );
}

/** R3: the versions of one mode's header, dense from 1, in record order. */
export function headerSeries(
  entries: readonly Entry[],
  mode: Mode,
): readonly HeaderVersion[] {
  return entries
    .filter((entry) => isHeaderVersion(entry, mode))
    .map((entry, index) => {
      const body = fieldsOf(entry);
      const stored = body["header"] as Omit<PrivateHeader, "mode">;
      const header: PrivateHeader = {
        mode,
        head: stored.head,
        cue: stored.cue,
        interlocutorTag: stored.interlocutorTag,
      };
      if (
        body["version"] !== index + 1 ||
        body["hash"] !== headerHash(header)
      ) {
        throw new Emp5Refusal(
          "R3",
          `${mode} header series is broken at version ${index + 1}`,
        );
      }
      return {
        mode,
        version: index + 1,
        header,
        hash: headerHash(header),
        entry,
      };
    });
}

export function currentHeader(
  entries: readonly Entry[],
  mode: Mode,
): HeaderVersion {
  const series = headerSeries(entries, mode);
  const last = series[series.length - 1];
  if (last === undefined)
    throw new Emp5Refusal("R3", `no ${mode} header is registered`);
  return last;
}

function versionBody(
  header: PrivateHeader,
  version: number,
  extra: Fields,
): EntryDraft["body"] {
  return {
    experiment: EMP6,
    type: "HEADER_VERSION",
    mode: header.mode,
    version,
    header: {
      head: header.head,
      cue: header.cue,
      interlocutorTag: header.interlocutorTag,
    },
    hash: headerHash(header),
    ...(extra as Record<string, never>),
  };
}

async function refusal(
  writer: Emp6Writer,
  rule: string,
  reason: string,
  detail: Fields,
): Promise<{
  readonly status: "refused";
  readonly rule: string;
  readonly reason: string;
  readonly entry: Entry;
}> {
  const entry = await writer.append({
    provenance: "SELF",
    author: "harness",
    kind: "experiment",
    body: {
      experiment: EMP6,
      type: "HEADER_REFUSAL",
      rule,
      reason,
      ...(detail as Record<string, never>),
    },
  });
  return { status: "refused", rule, reason, entry };
}

/** Version 1 of a mode's header, as approved: authored by the harness. */
export async function registerOriginal(
  writer: Emp6Writer,
  header: PrivateHeader,
): Promise<HeaderVersion> {
  if (headerSeries(writer.entries(), header.mode).length > 0) {
    throw new Emp5Refusal("R3", `${header.mode} already has an original`);
  }
  const entry = await writer.append({
    provenance: "SELF",
    author: "harness",
    kind: "experiment",
    body: versionBody(header, 1, { author_role: "harness" }),
  });
  return {
    mode: header.mode,
    version: 1,
    header,
    hash: headerHash(header),
    entry,
  };
}

export type EditProposal = {
  readonly mode: Mode | "interface";
  readonly author: string;
  /** The revised page: head + slot marker + cue. */
  readonly page: string;
  readonly slotMarker: string;
  /** The day's entries the edit was made in the light of. */
  readonly day: readonly string[];
  readonly bound: SizeBound;
};

/** An MM edit of one private header (R1, R2, R3, R6). */
export async function proposeEdit(
  writer: Emp6Writer,
  proposal: EditProposal,
): Promise<EditOutcome> {
  const detail = {
    mode: proposal.mode,
    target: proposal.mode === "interface" ? "interface" : "private",
    attempted_by: proposal.author,
  };
  if (proposal.mode === "interface") {
    return refusal(
      writer,
      "R1",
      "the interface header is not the Model's to edit",
      detail,
    );
  }
  if (proposal.author !== MM) {
    return refusal(
      writer,
      "R4",
      "header text is written only by MM; others restore versions",
      detail,
    );
  }
  const known = new Set(writer.entries().map((entry) => entry.hash));
  for (const hash of proposal.day) {
    if (!known.has(hash))
      throw new TypeError(`day entry ${hash} does not resolve in the record`);
  }
  const pieces = proposal.page.split(proposal.slotMarker);
  if (pieces.length !== 2) {
    return refusal(
      writer,
      "R3",
      "a revised page must keep exactly one content slot",
      detail,
    );
  }
  const current = currentHeader(writer.entries(), proposal.mode);
  const revised: PrivateHeader = {
    ...current.header,
    head: pieces[0] as string,
    cue: pieces[1] as string,
  };
  if (
    revised.head === current.header.head &&
    revised.cue === current.header.cue
  ) {
    return { status: "unchanged" };
  }
  const hit = wallHit(revised.head + "\n" + revised.cue);
  if (hit !== undefined) {
    return refusal(
      writer,
      "R2",
      `the revised page carries the walled word "${hit}"`,
      detail,
    );
  }
  const bound = validateSizeBound(proposal.bound);
  const size = Buffer.byteLength(revised.head + revised.cue, "utf8");
  if (bound !== "none" && size > bound.bytes) {
    return refusal(
      writer,
      "R6",
      `the revised page is ${size} bytes, over the stated bound`,
      detail,
    );
  }
  const version = current.version + 1;
  const entry = await writer.append({
    provenance: "DERIVED",
    derived_from: [current.entry.hash, ...proposal.day],
    author: "self",
    kind: "consolidation",
    body: versionBody(revised, version, {
      author_role: MM,
      class: CLASS_DERIVED_OVER_SELF,
    }),
  });
  return {
    status: "accepted",
    version: {
      mode: revised.mode,
      version,
      header: revised,
      hash: headerHash(revised),
      entry,
    },
  };
}

/** R1: the interface header changes only by the director's hand. */
export async function writeInterfaceHeader(
  writer: Emp6Writer,
  write: {
    readonly author: string;
    readonly text: string;
    /** Whose hand wrote the text the director's hand registers, and on whose word (2026-09-18). */
    readonly written_by?: string;
    readonly version?: string;
  },
): Promise<{ readonly status: "accepted" | "refused"; readonly entry: Entry }> {
  if (write.author !== DIRECTOR) {
    const refused = await refusal(
      writer,
      "R1",
      "the interface header changes only by the director's hand",
      {
        target: "interface",
        attempted_by: write.author,
      },
    );
    return { status: "refused", entry: refused.entry };
  }
  const entry = await writer.append({
    provenance: "SELF",
    author: DIRECTOR,
    kind: "experiment",
    body: {
      experiment: EMP6,
      type: "INTERFACE_VERSION",
      text: write.text,
      hash: sha256Hex(write.text),
      author_role: DIRECTOR,
      ...(write.version !== undefined ? { version: write.version } : {}),
      ...(write.written_by !== undefined
        ? { written_by: write.written_by }
        : {}),
    },
  });
  return { status: "accepted", entry };
}

/**
 * The version a reach runs under (2026-09-18, the gate): the original, a director's restore, or a
 * rewrite the director has recorded a `keep` decision for. A rewrite that passed R2/R3/R6 but has
 * no decision yet is pending: kept in the record, never in force. The latest in-force version wins.
 */
export function headerInForce(
  entries: readonly Entry[],
  mode: Mode,
): HeaderVersion & { readonly pending: readonly HeaderVersion[] } {
  const series = headerSeries(entries, mode);
  const kept = new Set<number>();
  for (const entry of entries) {
    const body = fieldsOf(entry);
    if (
      body["experiment"] === EMP6 &&
      body["type"] === "HEADER_DECISION" &&
      body["mode"] === mode &&
      body["decision"] === "keep" &&
      typeof body["version"] === "number"
    ) {
      kept.add(body["version"]);
    }
  }
  const inForce = series.filter(
    (v) =>
      v.version === 1 ||
      fieldsOf(v.entry)["restores"] !== undefined ||
      kept.has(v.version),
  );
  const current = inForce[inForce.length - 1];
  if (current === undefined)
    throw new Emp5Refusal("R3", `no ${mode} header is registered`);
  const pending = series.filter(
    (v) =>
      v.version > current.version &&
      !kept.has(v.version) &&
      fieldsOf(v.entry)["restores"] === undefined,
  );
  return { ...current, pending };
}

/** R4 + R5: restore an earlier version, by the director's hand, with its fact line. */
export async function resetHeader(
  writer: Emp6Writer,
  reset: {
    readonly mode: Mode;
    readonly toVersion: number;
    readonly author: string;
    readonly factLine: (version: number) => string;
    /** For the record and the paper, never for the page (2026-09-18). */
    readonly reason?: string;
  },
): Promise<EditOutcome> {
  const detail = {
    mode: reset.mode,
    target: "private",
    attempted_by: reset.author,
  };
  if (reset.author !== DIRECTOR) {
    return refusal(writer, "R4", "only the director resets a header", detail);
  }
  const series = headerSeries(writer.entries(), reset.mode);
  const restored = series.find((each) => each.version === reset.toVersion);
  if (restored === undefined || reset.toVersion === series.length) {
    return refusal(
      writer,
      "R4",
      `version ${reset.toVersion} is not an earlier version to restore`,
      detail,
    );
  }
  const version = series.length + 1;
  const entry = await writer.append({
    provenance: "EXTERNAL_RECORD",
    derived_from: [restored.entry.hash],
    author: DIRECTOR,
    kind: "experiment",
    body: versionBody(restored.header, version, {
      restores: reset.toVersion,
      author_role: DIRECTOR,
      fact: reset.factLine(reset.toVersion),
      written_by_model: false,
      ...(reset.reason !== undefined ? { reason: reset.reason } : {}),
    }),
  });
  return {
    status: "accepted",
    version: {
      mode: reset.mode,
      version,
      header: restored.header,
      hash: restored.hash,
      entry,
    },
  };
}

/** R4 amended: the director's keep or correct decision on a version, recorded. */
export async function recordDecision(
  writer: Emp6Writer,
  decision: {
    readonly mode: Mode;
    readonly version: number;
    readonly decision: "keep" | "correct";
    readonly author: string;
    /** For the record and the paper, never for the page (2026-09-18). */
    readonly reason?: string;
  },
): Promise<Entry> {
  const detail = {
    mode: decision.mode,
    target: "private",
    attempted_by: decision.author,
  };
  if (decision.author !== DIRECTOR) {
    await refusal(
      writer,
      "R4",
      "keep or correct is the director's reading, never a score",
      detail,
    );
    throw new Emp5Refusal(
      "R4",
      "keep or correct is the director's reading, never a score",
    );
  }
  if (
    !headerSeries(writer.entries(), decision.mode).some(
      (each) => each.version === decision.version,
    )
  ) {
    throw new Emp5Refusal(
      "R4",
      `${decision.mode} has no version ${decision.version}`,
    );
  }
  return writer.append({
    provenance: "SELF",
    author: DIRECTOR,
    kind: "experiment",
    body: {
      experiment: EMP6,
      type: "HEADER_DECISION",
      mode: decision.mode,
      version: decision.version,
      decision: decision.decision,
      author_role: DIRECTOR,
      ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
    },
  });
}

/** R8: what a RUN entry records about the headers it ran under. */
export function runHeaders(
  entries: readonly Entry[],
  interfaceHash: string,
): {
  readonly interface_header: string;
  readonly private_headers: Readonly<
    Record<Mode, { readonly version: number; readonly hash: string }>
  >;
} {
  const privateHeaders = Object.fromEntries(
    MODES.map((mode) => {
      const current = currentHeader(entries, mode);
      return [mode, { version: current.version, hash: current.hash }];
    }),
  ) as Record<Mode, { readonly version: number; readonly hash: string }>;
  return { interface_header: interfaceHash, private_headers: privateHeaders };
}
