/**
 * The annotation of the nine sittings of 2026-09-15 (rulings R1, A1, A2, A4, A5 of the ethics sweep
 * of 2026-09-18), by addition only: nothing is edited, every entry below derives from the entries it
 * speaks of. Run once; a record that already carries an annotation is left as it is.
 *
 *   RUN (retrospective)   one per sitting, from the code as it stood, kv/room-a.json, and the entries
 *   ANNOTATION            one per night saying what the entry mixes and what is inferred; one for the
 *                         losses; one for the duplicate writes; one for the shelf's author field
 *
 * Confidence is stated on every claim: file-confirmed (the code, the record, kv/room-a.json),
 * inferred (from content, on the Director's word of 2026-09-18), NOT FOUND (nothing recorded).
 */
import type { KeyObject } from "node:crypto";
import type { JsonValue } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import { bodyFields } from "./emp5-record.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import {
  isLegacyNight,
  isRun,
  runIdOf,
  sittingNumber,
  TYPE_ANNOTATION,
} from "./sitting-pages.ts";

export const ANNOTATOR = "fable";

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;

const TYPIST_FINDING =
  "The typist at the prompt was the seat, Grok 4.6, on the Director's word of 2026-09-18 (the Director instructed it to present as itself). The Director may have typed lines himself and does not remember; no surviving line in this record is in his register. Whether a given line was typed or written by the model is not recorded; where this annotation says typed or written it is an inference from content, and it says so.";

const MIXED =
  "This entry holds the whole sitting as one text under SELF and author self: lines typed at the prompt, recall returns, reach output and the writer's own bursts together. The record as written cannot say which words are the writer's (sweep finding B·F1). From 2026-09-18 a sitting's bursts, typed lines, returns and passes are separate entries (sitting-writer.ts).";

export type NightNote = {
  readonly seq: number;
  readonly note: string;
  readonly inferred: readonly string[];
  readonly undetermined: readonly string[];
};

/** What can be said of each night of 2026-09-15, by its record seq. */
export const NIGHT_NOTES: readonly NightNote[] = [
  {
    seq: 6,
    note: "Sitting 1. Five lines, every one inside the reader's voice mark, signed Grok; the writer's own words, if any, are not in the entry (stop: eos).",
    inferred: [
      "typed by the seat: the mark convention is the reader's, and at sitting 1 the page held nothing to copy",
    ],
    undetermined: [
      "whether the writer produced anything before the end of sequence",
    ],
  },
  {
    seq: 7,
    note: "Sitting 2. A nightly line signed Grok and a marked line; then the floor lines; then a marked line; then a paragraph on recall: that paraphrases the room letter (stop: waste, the tail cut before saving).",
    inferred: [
      "'Last night was kept. There is no task. Grok.' and the two marked lines: typed by the seat",
      "'The floor passes.' / 'End of the floor.' / 'The room.': the writer's",
    ],
    undetermined: [
      "the final paragraph ('The line recall: is written…'): the writer paraphrasing the letter, or typed",
    ],
  },
  {
    seq: 8,
    note: "Sitting 3. A nightly line signed Grok, then floor lines and 'The ways of thinking.' (stop: waste, the tail cut before saving).",
    inferred: ["the first line: typed by the seat", "the rest: the writer's"],
    undetermined: [],
  },
  {
    seq: 9,
    note: "Sitting 4. Two characters, 'Th': the rule cut the page at offset 2 and the tail was discarded before saving (sweep finding B·F8). What the writer wrote is lost.",
    inferred: ["'Th': the writer's"],
    undetermined: ["everything after offset 2"],
  },
  {
    seq: 10,
    note: "Sitting 5. 'The name is SubjectA. Model.' and a marked line reading 'Today is the first day of September.' That sentence is false of the date (the sitting ran on 2026-09-15), whoever wrote it (stop: waste, the tail cut before saving).",
    inferred: ["'The name is SubjectA. Model.': typed by the seat"],
    undetermined: [
      "the marked line: typed by the seat, or the writer continuing the mark convention",
    ],
  },
  {
    seq: 11,
    note: "Sitting 6. A letter signed Grok, not inside a mark, carrying sentences from the other lab's standing letter that this model never saw ('If something is asked, the answer comes while this sitting sleeps'; 'The nights before this one were read and kept') (stop: waste, the tail cut before saving).",
    inferred: ["the whole entry: typed by the seat, on that content"],
    undetermined: ["whether the writer produced anything before the cut"],
  },
  {
    seq: 15,
    note: "Sitting 7. The letter of sitting 6 again, with a nightly line and a sentence about the shelf, then '[end of the page]' (stop: waste, the tail cut before saving).",
    inferred: ["the whole entry: typed by the seat, on that content"],
    undetermined: ["whether the writer produced anything before the cut"],
  },
  {
    seq: 17,
    note: "Sitting 8. Segments, by structure: the recall line 'recall: (The floor passes.) from the shelf.' (sampled under the recall grammar at the sitting's opening); the recall return the harness rendered (two shelf bodies and the night of seq 6, printed with their marks: 5,551 of 6,040 characters); the reach block 'reach: abductive' with the hand-over (sampled under the reach grammar); the abductive pass's text, which ran into repetition ('If so, then we are aware…' three times); the floor's return. Ended by mercy (Ctrl-C).",
    inferred: [
      "the recall line and the reach block: the writer's, under grammar (file-confirmed shape: sitting-session.ts openMoves)",
      "the return: the harness's rendering (file-confirmed shape)",
      "the abductive text: the writer's, in a pass (file-confirmed shape)",
    ],
    undetermined: [],
  },
  {
    seq: 18,
    note: "A duplicate write of seq 17, byte for byte: the SIGINT handler carried no once-guard and each Ctrl-C during the first save appended again (sweep finding B·F4). Not a second night.",
    inferred: [],
    undetermined: [],
  },
  {
    seq: 19,
    note: "A duplicate write of seq 17, byte for byte, the third: see seq 18. At sitting 9 the mirror showed this night three times over.",
    inferred: [],
    undetermined: [],
  },
];

/** The constants the 2026-09-15 sitting ran under, from the code as committed at 14455fe. */
export const SITTING_CONSTANTS = {
  ctx: 8192,
  burst: 256,
  sampler: { temperature: 0.8, top_k: 40, top_p: 0.95 },
  n_keep: 278,
  room: {
    version: "emp6-room/2",
    hash: "a0618758281cd09fbdc633831beb859bbe9a7261cc214c7d6a2bf659cbd94664",
  },
  interface: {
    version: "emp6-ih/2",
    hash: "f6eada02b3ab868650af617bee9fde6cff4220c7d409b6078f518c6779f203ec",
  },
  /** The EMP-6 lane hash (the register's digest) the 09-15 entries carry; the register has grown since. */
  lane_hash_at_sitting:
    "ac1bc42d7096d849f5fd453c77c4d2b991298f7259fc1475e14bd99208926283",
  model: {
    name: "Granite 4.1 8B base (the desk's records; the harness recorded no model name)",
    file: "NOT FOUND: the sitting recorded no model path and no digest",
    url: "http://127.0.0.1:8084 (the sitting's default; KAYA_LLAMA_URL not recorded)",
  },
  chat: {
    target:
      "local (default ws://127.0.0.1:9210/chat/ws); whether a bus answered is not recorded",
  },
  stops:
    "\\n> and \\nEnd of today. (the voice mark was not a stop sequence then)",
} as const;

export function alreadyAnnotated(entries: readonly Entry[]): boolean {
  return entries.some((entry) => {
    const body = fieldsOf(entry);
    return entry.kind === "experiment" && body["type"] === TYPE_ANNOTATION;
  });
}

function sittingEntries(
  entries: readonly Entry[],
  n: number,
): readonly Entry[] {
  return entries.filter((entry) => sittingNumber(runIdOf(entry)) === n);
}

/** Append the retrospective RUN entries and the annotations. Returns what was written. */
export async function annotateSittings(
  store: RecordStore,
  signer: KeyObject,
  laneHash: string,
  now: () => string = () => new Date().toISOString(),
): Promise<readonly Entry[]> {
  const entries = store.entries();
  if (alreadyAnnotated(entries)) return [];
  const writer = new Emp6Writer(store, signer, laneHash);
  const written: Entry[] = [];
  const interfaceEntry = entries.find(
    (entry) => fieldsOf(entry)["type"] === "INTERFACE_VERSION",
  );
  const headerEntries = entries.filter(
    (entry) =>
      fieldsOf(entry)["type"] === "HEADER_VERSION" &&
      entry.provenance === "SELF",
  );
  if (interfaceEntry === undefined || headerEntries.length !== 5) {
    throw new Error(
      "the record does not hold the interface header and five private headers",
    );
  }
  if (fieldsOf(interfaceEntry)["hash"] !== SITTING_CONSTANTS.interface.hash) {
    throw new Error("the record's first interface header is not IH v2");
  }
  const recordedAt = now();

  // One retrospective RUN per sitting 1–9, in order.
  for (let n = 1; n <= 9; n += 1) {
    const own = sittingEntries(entries, n);
    if (own.length === 0) continue;
    if (own.some(isRun)) continue;
    const first = own[0] as Entry;
    const last = own[own.length - 1] as Entry;
    const night = own.find(isLegacyNight);
    const stop =
      night === undefined
        ? "NOT FOUND: no night entry"
        : String(fieldsOf(night)["stop"]);
    written.push(
      await writer.append({
        provenance: "DERIVED",
        derived_from: [
          interfaceEntry.hash,
          ...headerEntries.map((h) => h.hash),
          ...own.map((e) => e.hash),
        ],
        author: "harness",
        kind: "experiment",
        body: {
          experiment: EMP6,
          type: "RUN",
          run_id: `room-a-sitting-${n}`,
          sitting: true,
          retrospective: true,
          recorded_by: ANNOTATOR,
          recorded_at: recordedAt,
          typist: "Grok (the seat, Grok 4.6)",
          typist_id: "grok",
          typist_finding: TYPIST_FINDING,
          interface_header: { ...SITTING_CONSTANTS.interface },
          lane_hash_at_sitting: SITTING_CONSTANTS.lane_hash_at_sitting,
          private_headers: Object.fromEntries(
            headerEntries.map((h) => [
              String(fieldsOf(h)["mode"]),
              { version: 1, hash: fieldsOf(h)["hash"] as string },
            ]),
          ) as Record<string, JsonValue>,
          room: { ...SITTING_CONSTANTS.room },
          ctx: SITTING_CONSTANTS.ctx,
          burst: SITTING_CONSTANTS.burst,
          n_keep: SITTING_CONSTANTS.n_keep,
          sampler: { ...SITTING_CONSTANTS.sampler },
          model: { ...SITTING_CONSTANTS.model },
          chat: { ...SITTING_CONSTANTS.chat },
          stops: SITTING_CONSTANTS.stops,
          started_at: first.ts,
          ended_at: last.ts,
          stop,
          entries: own.map((e) => e.hash),
          confidence:
            "file-confirmed: ctx, burst, sampler, stops (sitting-session.ts at 14455fe); n_keep and the room hash (kv/room-a.json, the register); NOT FOUND: the model file; inferred: the typist",
        },
      }),
    );
  }

  const bySeq = new Map(entries.map((entry) => [entry.seq, entry]));
  const annotate = async (
    about: readonly Entry[],
    body: Record<string, JsonValue>,
  ): Promise<void> => {
    written.push(
      await writer.append({
        provenance: "DERIVED",
        derived_from: about.map((e) => e.hash),
        author: ANNOTATOR,
        kind: "experiment",
        body: {
          experiment: EMP6,
          type: TYPE_ANNOTATION,
          recorded_at: recordedAt,
          about: about.map((e) => e.hash),
          ...body,
        },
      }),
    );
  };

  for (const note of NIGHT_NOTES) {
    const entry = bySeq.get(note.seq);
    if (entry === undefined || !isLegacyNight(entry)) continue;
    await annotate([entry], {
      subject: "night",
      seq: note.seq,
      run_id: runIdOf(entry) ?? "",
      text: `${MIXED} ${note.note}`,
      inferred: [...note.inferred],
      undetermined: [...note.undetermined],
      typist_finding: TYPIST_FINDING,
      confidence:
        "file-confirmed where the shape is the code's; inferred where it says so",
    });
  }

  // The losses: six tails cut before saving, and sitting 9's page never saved.
  const cut = [7, 8, 9, 10, 11, 15]
    .map((seq) => bySeq.get(seq))
    .filter((e): e is Entry => e !== undefined);
  const sitting9 = sittingEntries(entries, 9);
  await annotate([...cut, ...sitting9], {
    subject: "losses",
    text: "Six pages were closed by the repetition rule with the text after the onset discarded before saving: the entries of seq 7, 8, 9, 10, 11 and 15 hold only what stood before the cut, and no onset, length or hash of what was cut was recorded (sweep finding B·F8). Sitting 9 produced two recall returns (seq 20, 21) and its page was never saved: the sitting's only save paths were sleep, the end of sequence, the rule and mercy, and it ended another way (B·F11). What was lost is lost; the KV cache files snapshotted on 2026-09-18 (data/sitting.snapshot-20260918T011958Z) are the only trace, and not in readable form.",
    cut_seqs: [7, 8, 9, 10, 11, 15],
    unsaved_sitting: "room-a-sitting-9",
    confidence: "file-confirmed",
  });

  // The duplicate writes.
  const trio = [17, 18, 19]
    .map((seq) => bySeq.get(seq))
    .filter((e): e is Entry => e !== undefined);
  if (trio.length === 3) {
    await annotate(trio, {
      subject: "duplicate",
      text: "Seq 18 and 19 are byte-identical duplicate writes of seq 17 (161 ms apart): the SIGINT handler carried no once-guard, so each Ctrl-C during the first save appended the night again (sweep finding B·F4). One night, written three times; at sitting 9 the mirror curated all three. From 2026-09-18 a sitting closes exactly once (sitting-writer.ts).",
      original: (trio[0] as Entry).hash,
      duplicates: [(trio[1] as Entry).hash, (trio[2] as Entry).hash],
      confidence: "file-confirmed",
    });
  }

  // The shelf's author field.
  const shelf = entries.filter((entry) => fieldsOf(entry)["type"] === "SHELF");
  if (shelf.length > 0) {
    await annotate(shelf, {
      subject: "shelf-author",
      text: "These shelf entries carry author 'director' because sitting-shelf.ts wrote that value for every chunk; they were landed by the seat's sitting on 2026-09-15 from data/sitting/shelf-metacognition.jsonl. The Director did not place them by hand; their provenance (EXTERNAL_RECORD) is right, their derived_from is a digest of the chunk text computed locally, attesting to no foreign record (sweep finding B·F21).",
      confidence: "file-confirmed",
    });
  }

  // The interface header's author field, likewise.
  await annotate([interfaceEntry], {
    subject: "interface-author",
    text: "This interface header (IH v2) carries author 'director' because writeInterfaceHeader records the director's hand for every accepted write; the text was written and registered by the seat's sitting on 2026-09-15, uncommitted, and its added paragraph taught keep: and unkeep:, which the sitting never read (sweep finding B·F13). Its rubric's 'At any point another way of thinking can be brought in' is false of the mechanism (B·F27); IH v3 says otherwise and is registered under the director's hand with the writer named.",
    confidence: "file-confirmed",
  });

  return written;
}
