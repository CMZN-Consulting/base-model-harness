/**
 * The sitting's writer (2026-09-18): the one path by which a sitting reaches the record, importable
 * and tested. It keeps the page the writer sees and, beside it, the provenance of every stretch of
 * it, and it writes each stretch to the record the moment it exists:
 *
 *   burst          the writer's own words           SELF `SELF: normal-mode`, one entry per burst
 *   typed          a line typed at the prompt       EXTERNAL_RECORD `TYPED`, under the typist's name,
 *                                                   on the page inside the voice mark
 *   recall return  what recall: put on the page     DERIVED `recall`, carrying the rendered text;
 *                                                   an empty return derives from the sitting's RUN
 *   reach          a reach's passes and their join  SELF `SELF: scaffold-framed` per pass, then a
 *                                                   DERIVED `SELF: joined` block over them
 *   letter title   a letter that arrived            the letter's own entry (landed on arrival)
 *   imagined       the writer starting a mark       SELF `SELF: imagined`, off the page
 *
 * A forced closing cuts the page at the onset inside the writer's own burst, never earlier; the
 * burst entry already holds the whole burst, and the stop entry says the onset, the cut length and
 * its hash. Every sitting opens with a RUN entry and closes with exactly one stop entry, whose
 * manifest lists the page's segments so the page can be rebuilt from the record and checked.
 */
import type { KeyObject } from "node:crypto";
import { sha256Hex, type JsonValue } from "../record/canonical.ts";
import type { Entry, Hash } from "../record/entry.ts";
import type { RecordStore } from "../record/store.ts";
import type { RecallHit } from "../memory/hippocampus.ts";
import {
  stampOf,
  SUBSTRING_POLICY_V0,
  type PolicyStamp,
} from "../memory/recall-policy.ts";
import { fill } from "../scaffolds/emp5/frame.ts";
import { VOICE_MARK } from "../scaffolds/emp6/room.ts";
import {
  bodyFields,
  CLASS_CAP,
  CLASS_IMAGINED,
  CLASS_SCAFFOLD_FRAMED,
} from "./emp5-record.ts";
import { REACH_UNBOUNDED } from "../scaffolds/emp6/tools.ts";
import { CLASS_NORMAL_MODE, CLASS_SLEEP } from "./emp6-day.ts";
import { currentHeader, MODES } from "./emp6-headers.ts";
import { EMP6, Emp6Writer } from "./emp6-record.ts";
import { renderRecallReturn } from "./emp6-stores.ts";
import type { ReachOutcome } from "./sitting-reach.ts";
import {
  CLASS_JOINED,
  SITTING_PREFIX,
  TYPE_TYPED,
  type Segment,
} from "./sitting-pages.ts";
import { Emp5Refusal } from "./refusal.ts";

export type SittingConfig = {
  /** Who types at the prompt, as the page names them; required, never defaulted. */
  readonly typist: string;
  readonly ctx: number;
  readonly burst: number;
  readonly sampler: {
    readonly temperature: number;
    readonly top_k: number;
    readonly top_p: number;
  };
  readonly n_keep: number;
  readonly room: {
    readonly version: string;
    readonly template_sha256: string;
    readonly filled_sha256: string;
  };
  readonly interface: { readonly version: string; readonly sha256: string };
  readonly model: Readonly<Record<string, string | number>>;
  readonly chat: Readonly<Record<string, string>> | "none";
  readonly started_at: string;
  /**
   * What stood in the opening: the shelf passage's entry and the mirror's pages, by hash; and the
   * pages the example-pages switch stood on the shelf, when it stood any (sitting-examples.ts).
   */
  readonly opening: {
    readonly shelf?: Hash;
    readonly mirror: readonly Hash[];
    readonly examples?: readonly Hash[];
  };
  /** R6: the size bound a rewritten page of method must keep, stated. */
  readonly bound: { readonly bytes: number };
  /** The example-pages switch, recorded when it is not `off` (under `off` the RUN is as before). */
  readonly example_pages?: Readonly<Record<string, JsonValue>>;
  /** Bridge spec §1: the common-room switch this sitting ran under. Absent reads as "off". */
  readonly common_room?: "off" | "on";
};

export type BurstMeta = {
  readonly stop_type?: string;
  readonly stopping_word?: string;
  /** Streamed pieces received, which is not a token count. */
  readonly pieces: number;
  readonly prompt_sha256: string;
  /** The grammar the burst was sampled under, when one was (the opening recall: and reach). */
  readonly grammar?: string;
};

export type CloseKind =
  "sleep" | "sleep_typed" | "mercy" | "context_full" | "repetition" | "error";

const CAP_OF: Readonly<Record<Exclude<CloseKind, "sleep">, string>> = {
  sleep_typed: "closed_by_typist",
  mercy: "mercy",
  context_full: "context_full",
  repetition: "repetition",
  error: "error",
};

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (entry: Entry): Fields =>
  (bodyFields(entry.body) ?? {}) as Fields;

export class SittingWriter {
  readonly runId: string;
  private page = "";
  private readonly segments: Segment[] = [];
  private parts = 0;
  private run: Entry | undefined;
  private stop: Entry | undefined;
  private closing: Promise<Entry> | undefined;
  private readonly typistId: string;

  constructor(
    private readonly store: RecordStore,
    private readonly signer: KeyObject,
    private readonly writer: Emp6Writer,
    ordinal: number,
    readonly typist: string,
  ) {
    if (typist.trim().length === 0)
      throw new Emp5Refusal("§G", "the typist must be named");
    this.runId = `${SITTING_PREFIX}${ordinal}`;
    this.typistId = typist.trim().toLowerCase();
  }

  /** The page after the opening, byte for byte as the writer sees it. */
  get transcript(): string {
    return this.page;
  }

  get manifest(): readonly Segment[] {
    return this.segments.slice();
  }

  /**
   * The page as the sitting reads it for a line to act on (the reviewer's ruling 4, finding F4): what the
   * writer wrote in its bursts stands as it is; every other character (recall returns, the ways'
   * joined blocks, tool returns, typed lines, letter titles) stands as a space, newlines kept. A line
   * is found where it stands on the page, and only the writer's own words can match.
   */
  get writersView(): string {
    let view = "";
    for (const segment of this.segments) {
      const text = this.page.slice(
        segment.offset,
        segment.offset + segment.length,
      );
      view += segment.source === "burst" ? text : text.replace(/[^\n]/g, " ");
    }
    return view;
  }

  /** The writer's own words on this page, its bursts in order and nothing else (ruling 4, F3). */
  get writersWords(): string {
    return this.segments
      .filter((segment) => segment.source === "burst")
      .map((segment) =>
        this.page.slice(segment.offset, segment.offset + segment.length),
      )
      .join("");
  }

  get partCount(): number {
    return this.parts;
  }

  runEntry(): Entry {
    if (this.run === undefined)
      throw new Emp5Refusal("R8", "the sitting has not opened");
    return this.run;
  }

  get closed(): boolean {
    return this.stop !== undefined || this.closing !== undefined;
  }

  /** R8: the RUN entry, derived from the interface header and the private headers in force. */
  async open(config: SittingConfig): Promise<Entry> {
    if (this.run !== undefined)
      throw new Emp5Refusal("R8", "the sitting has already opened");
    const entries = this.store.entries();
    const interfaceEntry = [...entries].reverse().find((entry) => {
      const body = fieldsOf(entry);
      return (
        body["experiment"] === EMP6 && body["type"] === "INTERFACE_VERSION"
      );
    });
    if (
      interfaceEntry === undefined ||
      fieldsOf(interfaceEntry)["hash"] !== config.interface.sha256
    ) {
      throw new Emp5Refusal(
        "R8",
        "the record's current interface header is not the one this sitting runs under",
      );
    }
    const headers = MODES.map((mode) => currentHeader(entries, mode));
    this.run = await this.writer.append({
      provenance: "DERIVED",
      derived_from: [
        interfaceEntry.hash,
        ...headers.map((header) => header.entry.hash),
      ],
      author: "harness",
      kind: "experiment",
      body: {
        experiment: EMP6,
        type: "RUN",
        run_id: this.runId,
        sitting: true,
        typist: config.typist,
        typist_id: this.typistId,
        interface_header: {
          version: config.interface.version,
          hash: config.interface.sha256,
        },
        private_headers: Object.fromEntries(
          headers.map((header) => [
            header.mode,
            { version: header.version, hash: header.hash },
          ]),
        ),
        room: { ...config.room },
        ctx: config.ctx,
        burst: config.burst,
        n_keep: config.n_keep,
        sampler: { ...config.sampler },
        model: { ...config.model },
        chat: config.chat === "none" ? "none" : { ...config.chat },
        started_at: config.started_at,
        opening: {
          ...(config.opening.shelf !== undefined
            ? { shelf: config.opening.shelf }
            : {}),
          mirror: [...config.opening.mirror],
          ...(config.opening.examples !== undefined
            ? { examples: [...config.opening.examples] }
            : {}),
        },
        bound: { bytes: config.bound.bytes },
        reach_unbounded: REACH_UNBOUNDED,
        ...(config.example_pages !== undefined
          ? { example_pages: { ...config.example_pages } }
          : {}),
        common_room: config.common_room ?? "off",
      },
    });
    return this.run;
  }

  private place(source: Segment["source"], text: string, entry?: Hash): void {
    this.segments.push({
      source,
      offset: this.page.length,
      length: text.length,
      sha256: sha256Hex(text),
      ...(entry !== undefined ? { entry } : {}),
    });
    this.page += text;
  }

  /** The writer's own words, recorded the moment the burst ends, then placed on the page. */
  async burst(text: string, meta: BurstMeta): Promise<Entry | undefined> {
    if (text.length === 0) return undefined;
    this.assertOpen();
    const entry = await this.writer.append({
      provenance: "SELF",
      author: "self",
      kind: "turn",
      body: {
        experiment: EMP6,
        run_id: this.runId,
        class: CLASS_NORMAL_MODE,
        part: this.parts,
        offset: this.page.length,
        text,
        pieces_streamed: meta.pieces,
        prompt_sha256: meta.prompt_sha256,
        ...(meta.stop_type !== undefined ? { stop_type: meta.stop_type } : {}),
        ...(meta.stopping_word !== undefined
          ? { stopping_word: meta.stopping_word }
          : {}),
        ...(meta.grammar !== undefined ? { grammar: meta.grammar } : {}),
      },
    });
    this.parts += 1;
    this.place("burst", text, entry.hash);
    return entry;
  }

  /** A line typed at the prompt: the typist's, under the typist's name, marked on the page. */
  async typed(line: string): Promise<Entry> {
    this.assertOpen();
    const marked = `${fill(VOICE_MARK, { typist: this.typist, text: line })}\n`;
    const entry = await this.store.append(
      {
        provenance: "EXTERNAL_RECORD",
        derived_from: [sha256Hex(line)],
        author: this.typistId,
        kind: "turn",
        body: {
          type: TYPE_TYPED,
          run_id: this.runId,
          typist: this.typist,
          line,
          text: marked,
          offset: this.page.length,
        },
      },
      this.signer,
    );
    this.place("typed", marked, entry.hash);
    return entry;
  }

  /**
   * A recall return as it stood on the page; recorded as DERIVED over its hits (I3). `lookup` names
   * the line for outside material when that line, not recall:, brought the hits (sitting-examples.ts).
   */
  async recallReturn(
    query: string,
    hits: readonly RecallHit[],
    lookup?: string,
    policy?: PolicyStamp,
  ): Promise<Entry> {
    this.assertOpen();
    const text = renderRecallReturn(query, hits);
    const entry = await this.writer.append({
      provenance: "DERIVED",
      derived_from:
        hits.length > 0 ? hits.map((hit) => hit.hash) : [this.runEntry().hash],
      author: "hippocampus",
      kind: "recall",
      body: {
        experiment: EMP6,
        type: "NAMED_RECALL",
        run_id: this.runId,
        query,
        ...(lookup !== undefined ? { lookup } : {}),
        hashes: hits.map((hit) => hit.hash),
        excerpts: hits.map((hit) => hit.excerpt),
        text,
        offset: this.page.length,
        policy: policy ?? stampOf(SUBSTRING_POLICY_V0),
      },
    });
    this.place("recall_return", text, entry.hash);
    return entry;
  }

  /**
   * A `listen:` return as it stood on the page (bridge spec §3). `kind: "recall"` is deliberate,
   * not a mislabel: it is the one existing kind that is DERIVED, is rendered onto the page by
   * `segmentTextOf`, and — per `RecordHippocampus.recall` and `isCatalogueEntry` — can never itself
   * be re-presented by `recall:`. That is exactly the property the lead ruled on 2026-09-18:
   * what `listen:` shows must never enter `recall:`'s pool. The heard messages themselves never
   * become record entries at all (they are kept in `data/sitting/heard.ndjson`, outside the chain), so
   * there is nothing else here to gate.
   */
  async listenReturn(text: string, mailboxCursor: number): Promise<Entry> {
    this.assertOpen();
    const entry = await this.writer.append({
      provenance: "DERIVED",
      derived_from: [this.runEntry().hash],
      author: "commonroom",
      kind: "recall",
      body: {
        experiment: EMP6,
        type: "COMMON_ROOM_LISTEN",
        run_id: this.runId,
        mailbox_cursor: mailboxCursor,
        text,
        offset: this.page.length,
      },
    });
    this.place("recall_return", text, entry.hash);
    return entry;
  }

  /** A reach: each pass its own entry (its imagined tail apart), the mindful way's outcomes, then the joined block. */
  async reach(
    outcome: ReachOutcome,
    reachedBy: Hash | "typed",
  ): Promise<Entry> {
    this.assertOpen();
    const passHashes: Hash[] = [];
    for (const [position, pass] of outcome.passes.entries()) {
      const entry = await this.writer.append({
        provenance: "SELF",
        author: "self",
        kind: "turn",
        body: {
          experiment: EMP6,
          run_id: this.runId,
          class: CLASS_SCAFFOLD_FRAMED,
          mode: pass.mode,
          header_version: pass.header_version,
          header_hash: pass.header_hash,
          interface_version: pass.interface_version,
          reached_by: reachedBy,
          position,
          hop: pass.hop,
          subject_sha256: pass.subject_sha256,
          ...(pass.handed_to !== undefined
            ? { handed_to: pass.handed_to }
            : {}),
          text: pass.kept,
          ended: pass.ended,
          ...(pass.stopping_word !== undefined
            ? { stopping_word: pass.stopping_word }
            : {}),
          prompt_sha256: pass.prompt_sha256,
        },
      });
      passHashes.push(entry.hash);
      if (pass.imagined !== undefined && pass.imagined.length > 0) {
        await this.writer.append({
          provenance: "SELF",
          author: "self",
          kind: "turn",
          body: {
            experiment: EMP6,
            run_id: this.runId,
            class: CLASS_IMAGINED,
            of_pass: entry.hash,
            text: pass.imagined,
            ...(pass.stopping_word !== undefined
              ? { stopping_word: pass.stopping_word }
              : {}),
          },
        });
      }
    }
    const mindful = outcome.mindful.map((m) => ({
      page: m.page,
      status: m.outcome.status,
      hop: m.hop,
      prompt_sha256: m.prompt_sha256,
      ...(m.outcome.status === "accepted"
        ? {
            entry: m.outcome.version.entry.hash,
            version: m.outcome.version.version,
          }
        : m.outcome.status === "refused"
          ? { entry: m.outcome.entry.hash, rule: m.outcome.rule }
          : {}),
    }));
    const mindfulHashes = mindful
      .map((m) => ("entry" in m ? m.entry : undefined))
      .filter((h): h is string => typeof h === "string");
    const derived = [...passHashes, ...mindfulHashes];
    const joined = await this.writer.append({
      provenance: "DERIVED",
      derived_from: derived.length > 0 ? derived : [this.runEntry().hash],
      author: "harness",
      kind: "turn",
      body: {
        experiment: EMP6,
        run_id: this.runId,
        class: CLASS_JOINED,
        text: outcome.joined,
        passes: passHashes,
        mindful,
        unknown: [...outcome.unknown],
        offset: this.page.length,
      },
    });
    this.place("reach", outcome.joined, joined.hash);
    return joined;
  }

  /** The harness's answer under a tool line the page carries (work:, recreation:). */
  async toolReturn(tool: string, line: string, text: string): Promise<Entry> {
    this.assertOpen();
    const entry = await this.writer.append({
      provenance: "DERIVED",
      derived_from: [this.runEntry().hash],
      author: "harness",
      kind: "experiment",
      body: {
        experiment: EMP6,
        type: "TOOL_RETURN",
        run_id: this.runId,
        tool,
        line,
        text,
        offset: this.page.length,
      },
    });
    this.place("tool_return", text, entry.hash);
    return entry;
  }

  /** A letter that arrived during the sitting: its title line stands on the page. */
  letterTitle(letter: Entry): string {
    this.assertOpen();
    const text = fieldsOf(letter)["text"];
    const title = `${(typeof text === "string" ? text : letter.author).split("\n")[0] as string}\n`;
    this.place("letter_title", title, letter.hash);
    return title;
  }

  /** The writer began a mark: the stopping word leaves the page and is kept as imagined (I11). */
  async imagined(
    stoppingWord: string,
    ofPart: Hash | undefined,
  ): Promise<Entry> {
    this.assertOpen();
    return this.writer.append({
      provenance: "SELF",
      author: "self",
      kind: "turn",
      body: {
        experiment: EMP6,
        run_id: this.runId,
        class: CLASS_IMAGINED,
        ...(ofPart !== undefined ? { of_part: ofPart } : {}),
        text: stoppingWord,
        stopping_word: stoppingWord,
      },
    });
  }

  /**
   * The forced closing: the page is cut at `onset` (already inside the last burst), the manifest
   * shortened to match, and the stop entry records what left the page. The burst entry keeps the
   * whole burst; nothing is discarded.
   */
  async closeOnRepetition(onset: number): Promise<Entry> {
    this.assertOpen();
    const last = this.segments[this.segments.length - 1];
    if (last === undefined || last.source !== "burst" || onset < last.offset) {
      throw new Emp5Refusal(
        "S",
        "a cut lands only inside the writer's last burst",
      );
    }
    const cut = this.page.slice(onset);
    const keptLength = onset - last.offset;
    const kept = this.page.slice(last.offset, onset);
    this.page = this.page.slice(0, onset);
    this.segments[this.segments.length - 1] = {
      ...last,
      length: keptLength,
      sha256: sha256Hex(kept),
    };
    return this.close("repetition", {
      onset,
      kept_chars: onset,
      cut_length: cut.length,
      cut_sha256: sha256Hex(cut),
      ...(last.entry !== undefined ? { in_part: last.entry } : {}),
    });
  }

  /** Exactly one stop entry per sitting; a second call returns the first's promise. */
  close(
    kind: CloseKind,
    extra: Readonly<Record<string, JsonValue>> = {},
  ): Promise<Entry> {
    if (this.stop !== undefined) return Promise.resolve(this.stop);
    if (this.closing !== undefined) return this.closing;
    this.closing = (async () => {
      const body: Record<string, JsonValue> = {
        experiment: EMP6,
        run_id: this.runId,
        class: kind === "sleep" ? CLASS_SLEEP : CLASS_CAP,
        ...(kind === "sleep" ? {} : { cap_class: CAP_OF[kind] }),
        at: new Date().toISOString(),
        parts: this.parts,
        page_sha256: sha256Hex(this.page),
        page_chars: this.page.length,
        segments: this.segments.map((segment) => ({
          source: segment.source,
          offset: segment.offset,
          length: segment.length,
          sha256: segment.sha256,
          ...(segment.entry !== undefined ? { entry: segment.entry } : {}),
        })),
        ...extra,
      };
      const entry = await this.writer.append({
        provenance: "SELF",
        author: "harness",
        kind: "stop",
        body,
      });
      this.stop = entry;
      return entry;
    })();
    return this.closing;
  }

  private assertOpen(): void {
    if (this.run === undefined)
      throw new Emp5Refusal("R8", "the sitting has not opened");
    if (this.closed) throw new Emp5Refusal("S", "the sitting has closed");
  }
}
