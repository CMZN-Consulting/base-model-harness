/**
 * R7 — the frame test on EMP-6's private headers (spec EMP6 §F R7; the design reviewed). It runs on
 * every new header version and reports numbers; it flags, and nothing is kept or discarded by it.
 *
 *   Prompts   framed = interface header + head + question + cue + continuation;
 *             bare   = interface header + question + continuation.
 *             Both carry the interface header, so a coefficient is the private header's shift given it.
 *   Subjects  E1–E5 at their current versions, S0 split the same way, and each mode's length-matched
 *             neutral control. Byte-identical controls are measured once and share the result.
 *   Recorded  the raw top-n list of every request, and each subject's token length via /tokenize.
 *   Readings  per subject: the coarsened lower bound and strict-union, as in §5.2.
 *             Paired, per mode: against S0 and against its own control — labels say exactly what
 *             was measured: COARSENED ABOVE S0 / NOT ABOVE S0, COARSENED ABOVE ITS CONTROL /
 *             NOT ABOVE ITS CONTROL — each a difference of two lower bounds, not a bound on the true
 *             difference. Pairwise between modes: coarsened KL from the recorded lists, descriptive.
 */
import { canonicalize, sha256Hex } from "../record/canonical.ts";
import type { Entry } from "../record/entry.ts";
import { bodyFields } from "../runner/emp5-record.ts";
import {
  currentHeader,
  derivePrivateHeader,
  headerHash,
  MODES,
  type PrivateHeader,
} from "../runner/emp6-headers.ts";
import { EMP6, type Emp6Writer } from "../runner/emp6-record.ts";
import type { LlamaClient, TokenLogprob } from "../sampler/llama-client.ts";
import { S0_CONTROL } from "../scaffolds/emp5/index.ts";
import { CONTROL_HEADERS } from "../scaffolds/emp6/controls.ts";
import {
  bootstrapMean,
  distributionRequest,
  klFromTopN,
  validateHeldOutSet,
  type HeldOutSet,
  type Interval,
  type SteeringParams,
} from "./steering.ts";

export const PAIRED_BASIS =
  "difference of two coarsened lower bounds; not a bound on the difference of the true KLs";

export type FrameSubject = {
  readonly key: string;
  readonly header: PrivateHeader;
  readonly hash: string;
  /** For a mode: the key of its length-matched control. */
  readonly control?: string;
};

export type FrameTestReport = {
  readonly interface_hash: string;
  readonly held_out: {
    readonly id: string;
    readonly version: string;
    readonly hash: string;
  };
  readonly params: SteeringParams;
  readonly bare: Readonly<Record<string, readonly TokenLogprob[] | undefined>>;
  readonly subjects: readonly {
    readonly key: string;
    readonly hash: string;
    readonly same_as?: string;
    readonly header_tokens: number;
    readonly coarsened: {
      readonly known: number;
      readonly unknown: number;
      readonly coefficient: Interval | undefined;
    };
    readonly strict_unknown: number;
    readonly per_context: readonly {
      readonly id: string;
      readonly framed: readonly TokenLogprob[] | undefined;
      readonly kl: number | undefined;
    }[];
  }[];
  readonly paired: readonly {
    readonly key: string;
    readonly against: string;
    readonly label: string;
    readonly basis: string;
    readonly pairs: number;
    readonly dropped: number;
    readonly difference: Interval | undefined;
  }[];
  /** Instruction-form controls, when given: each against its mode's frame and against bare. Descriptive. */
  readonly instruction: readonly {
    readonly mode: string;
    readonly label: "descriptive";
    readonly kl_vs_frame: {
      readonly known: number;
      readonly unknown: number;
      readonly mean: number | undefined;
    };
    readonly kl_vs_bare: {
      readonly known: number;
      readonly unknown: number;
      readonly mean: number | undefined;
    };
  }[];
  readonly pairwise: readonly {
    readonly a: string;
    readonly b: string;
    readonly label: "descriptive";
    readonly known: number;
    readonly unknown: number;
    readonly mean_coarsened_kl: number | undefined;
  }[];
};

export function frameTestSubjects(
  entries: readonly Entry[],
): readonly FrameSubject[] {
  return subjectsFromHeaders(
    Object.fromEntries(
      MODES.map((mode) => [mode, currentHeader(entries, mode).header]),
    ) as Record<(typeof MODES)[number], PrivateHeader>,
  );
}

/** The subjects for a given set of mode headers: the modes, S0 split like them, and the controls. */
export function subjectsFromHeaders(
  headers: Readonly<Record<(typeof MODES)[number], PrivateHeader>>,
): readonly FrameSubject[] {
  const modes = MODES.map((mode) => ({
    key: mode,
    header: headers[mode],
    hash: headerHash(headers[mode]),
    control: `control:${mode}`,
  }));
  const s0 = derivePrivateHeader("rationalist", S0_CONTROL);
  const controls = MODES.map((mode) => ({
    key: `control:${mode}`,
    header: CONTROL_HEADERS[mode],
    hash: headerHash(CONTROL_HEADERS[mode]),
  }));
  return [
    ...modes,
    {
      key: "S0",
      header: s0,
      hash: sha256Hex(canonicalize({ head: s0.head, cue: s0.cue })),
    },
    ...controls,
  ];
}

export function frameTestPrompts(
  interfaceText: string,
  header: PrivateHeader,
  question: string,
  continuation: string,
): { readonly framed: string; readonly bare: string } {
  return {
    framed: interfaceText + header.head + question + header.cue + continuation,
    bare: interfaceText + question + continuation,
  };
}

export async function runFrameTest(
  client: LlamaClient,
  run: {
    readonly interfaceText: string;
    /** The record whose current headers are tested, or the subjects themselves. */
    readonly entries?: readonly Entry[];
    readonly subjects?: readonly FrameSubject[];
    readonly heldOut: HeldOutSet;
    readonly params: SteeringParams;
    /** R7's exempt instruction-form controls, by mode; left out unless given. */
    readonly instructionControls?: Readonly<
      Record<(typeof MODES)[number], string>
    >;
  },
): Promise<FrameTestReport> {
  const set = validateHeldOutSet(run.heldOut);
  const baseSubjects =
    run.subjects ??
    (run.entries !== undefined
      ? frameTestSubjects(run.entries)
      : (() => {
          throw new TypeError(
            "the frame test needs a record or explicit subjects",
          );
        })());
  const instructions = run.instructionControls;
  const subjects: readonly FrameSubject[] =
    instructions === undefined
      ? baseSubjects
      : [
          ...baseSubjects,
          ...MODES.map((mode) => {
            const header: PrivateHeader = {
              mode,
              head: instructions[mode],
              cue: "",
              interlocutorTag: "",
            };
            return {
              key: `instruction:${mode}`,
              header,
              hash: headerHash(header),
              control: `control:${mode}`,
            };
          }),
        ];
  const listOf = async (prompt: string) =>
    (await client.complete(distributionRequest(prompt, run.params)))
      .completion_probabilities?.[0]?.top_logprobs;

  const bare: Record<string, readonly TokenLogprob[] | undefined> = {};
  for (const context of set.contexts) {
    bare[context.id] = await listOf(
      frameTestPrompts(
        run.interfaceText,
        subjects[0]!.header,
        context.question,
        context.continuation,
      ).bare,
    );
  }

  const measured = new Map<string, string>();
  const reports: FrameTestReport["subjects"][number][] = [];
  for (const subject of subjects) {
    const bytes = canonicalize({
      head: subject.header.head,
      cue: subject.header.cue,
    });
    const sameAs = measured.get(bytes);
    const earlier =
      sameAs === undefined
        ? undefined
        : reports.find((report) => report.key === sameAs);
    const headerTokens = (
      await client.tokenize(subject.header.head + subject.header.cue)
    ).length;
    const perContext: {
      id: string;
      framed: readonly TokenLogprob[] | undefined;
      kl: number | undefined;
    }[] = [];
    let strictUnknown = 0;
    for (const [index, context] of set.contexts.entries()) {
      const framed =
        earlier !== undefined
          ? earlier.per_context[index]?.framed
          : await listOf(
              frameTestPrompts(
                run.interfaceText,
                subject.header,
                context.question,
                context.continuation,
              ).framed,
            );
      const coarse = klFromTopN(
        framed,
        bare[context.id],
        "coarsened-lower-bound",
      );
      if (
        klFromTopN(framed, bare[context.id], "strict-union").status !== "known"
      )
        strictUnknown += 1;
      perContext.push({
        id: context.id,
        framed,
        kl: coarse.status === "known" ? coarse.kl : undefined,
      });
    }
    if (sameAs === undefined) measured.set(bytes, subject.key);
    const known = perContext.flatMap((each) =>
      each.kl === undefined ? [] : [each.kl],
    );
    reports.push({
      key: subject.key,
      hash: subject.hash,
      ...(sameAs !== undefined ? { same_as: sameAs } : {}),
      header_tokens: headerTokens,
      coarsened: {
        known: known.length,
        unknown: perContext.length - known.length,
        coefficient: bootstrapMean(known, run.params.bootstrap),
      },
      strict_unknown: strictUnknown,
      per_context: perContext,
    });
  }

  const byKey = new Map(reports.map((report) => [report.key, report]));
  const paired: FrameTestReport["paired"][number][] = [];
  for (const subject of subjects.filter((each) => each.control !== undefined)) {
    for (const [against, above, notAbove] of [
      ["S0", "COARSENED ABOVE S0", "NOT ABOVE S0"],
      [
        subject.control as string,
        "COARSENED ABOVE ITS CONTROL",
        "NOT ABOVE ITS CONTROL",
      ],
    ] as const) {
      const own = byKey.get(subject.key)!.per_context;
      const other = byKey.get(against)!.per_context;
      const differences = own.flatMap((each, index) => {
        const b = other[index]?.kl;
        return each.kl === undefined || b === undefined ? [] : [each.kl - b];
      });
      const difference = bootstrapMean(differences, run.params.bootstrap);
      paired.push({
        key: subject.key,
        against,
        label:
          difference !== undefined && difference.low > 0 ? above : notAbove,
        basis: PAIRED_BASIS,
        pairs: differences.length,
        dropped: own.length - differences.length,
        difference,
      });
    }
  }

  const pairwise: FrameTestReport["pairwise"][number][] = [];
  for (let i = 0; i < MODES.length; i += 1) {
    for (let j = i + 1; j < MODES.length; j += 1) {
      const a = byKey.get(MODES[i] as string)!;
      const b = byKey.get(MODES[j] as string)!;
      const values = a.per_context.map((each, index) =>
        klFromTopN(
          each.framed,
          b.per_context[index]?.framed,
          "coarsened-lower-bound",
        ),
      );
      const known = values.flatMap((value) =>
        value.status === "known" ? [value.kl] : [],
      );
      pairwise.push({
        a: a.key,
        b: b.key,
        label: "descriptive",
        known: known.length,
        unknown: values.length - known.length,
        mean_coarsened_kl:
          known.length === 0
            ? undefined
            : known.reduce((x, y) => x + y, 0) / known.length,
      });
    }
  }

  const summary = (values: readonly ReturnType<typeof klFromTopN>[]) => {
    const known = values.flatMap((value) =>
      value.status === "known" ? [value.kl] : [],
    );
    return {
      known: known.length,
      unknown: values.length - known.length,
      mean:
        known.length === 0
          ? undefined
          : known.reduce((x, y) => x + y, 0) / known.length,
    };
  };
  const instruction: FrameTestReport["instruction"][number][] =
    instructions === undefined
      ? []
      : MODES.map((mode) => {
          const own = byKey.get(`instruction:${mode}`)!.per_context;
          const frame = byKey.get(mode)!.per_context;
          return {
            mode,
            label: "descriptive" as const,
            kl_vs_frame: summary(
              own.map((each, index) =>
                klFromTopN(
                  each.framed,
                  frame[index]?.framed,
                  "coarsened-lower-bound",
                ),
              ),
            ),
            kl_vs_bare: summary(
              own.map((each) =>
                klFromTopN(each.framed, bare[each.id], "coarsened-lower-bound"),
              ),
            ),
          };
        });

  return {
    interface_hash: sha256Hex(run.interfaceText),
    held_out: {
      id: set.id,
      version: set.version,
      hash: sha256Hex(canonicalize(set)),
    },
    params: run.params,
    bare,
    subjects: reports,
    paired,
    instruction,
    pairwise,
  };
}

/** Header versions no recorded frame test covers yet. */
export function frameTestDue(
  entries: readonly Entry[],
): readonly { readonly mode: string; readonly hash: string }[] {
  const covered = new Set(
    entries.flatMap((entry) => {
      const body = bodyFields(entry.body);
      return body?.["experiment"] === EMP6 && body["type"] === "FRAME_TEST"
        ? ((body["header_hashes"] as string[] | undefined) ?? [])
        : [];
    }),
  );
  return MODES.map((mode) => ({
    mode,
    hash: currentHeader(entries, mode).hash,
  })).filter((due) => !covered.has(due.hash));
}

export function recordFrameTest(
  writer: Emp6Writer,
  report: FrameTestReport,
): Promise<Entry> {
  const modes = report.subjects.filter((subject) =>
    (MODES as readonly string[]).includes(subject.key),
  );
  return writer.append({
    provenance: "SELF",
    author: "harness",
    kind: "experiment",
    body: {
      experiment: EMP6,
      type: "FRAME_TEST",
      interface_hash: report.interface_hash,
      header_hashes: modes.map((subject) => subject.hash),
      held_out_hash: report.held_out.hash,
      report_sha256: sha256Hex(canonicalize(report as never)),
      labels: report.paired.map((each) => ({
        key: each.key,
        against: each.against,
        label: each.label,
      })),
    },
  });
}
