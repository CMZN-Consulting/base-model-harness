import type { Claim, ExclusionReason, IndexRow, ScreenVote } from "./schema.ts";
import { CLAIMS, EXCLUSION_REASONS } from "./schema.ts";

export const SCREEN_A_PROMPT = `You are screen A for a claim-complete metacognition corpus.

Decide from the title and abstract only. Do not use fame, citation count, or whether you like the paper.

INCLUDE if and only if the paper directly tests one of C1–C5:
- a meta-level construct is manipulated or used as a cause or mediator, AND
- a first-order outcome is reported (accuracy, learning, relapse, calibration of a decision that matters, model task score).

C1 constitutive: monitor vs experience / reportability.
C2 causal-regulatory: monitoring output changes what thinking happens next, and whether that pays.
C3 reactive: judging, verbalizing, or explaining changes the process observed.
C4 doxastic: beliefs or dispositions about thinking change first-order thinking.
C5 computational: a meta-level loop changes a model's first-order score, and whether only when the monitor is separate.

EXCLUDE using exactly one closed reason:
not-empirical, narrative-review, editorial, dissertation-only, scale-development, measurement-only, no-metalevel, no-first-order-outcome, animal-not-dissociation, theory-outside-locked-set, language, duplicate, retracted, unretrievable.

Correlating two questionnaires is out. "We taught metacognitive strategies" is in only if a first-order test exists. Animal work is out unless it tests monitor/monitored dissociation (C1). Theory is out except Flavell 1979, Nelson & Narens 1990, Ryle 1949, Fleming & Daw 2017.

Start from the knife. If either blade is missing, exclude.

Reply with JSON only: {"decision":"include"|"exclude"|"unsure","claim":"C1"|"C2"|"C3"|"C4"|"C5"|null,"reason":"<closed reason or null>","note":"<one sentence>"}`;

export const SCREEN_B_PROMPT = `You are screen B for a claim-complete metacognition corpus.

You do not see screen A's vote. Start from the outcome, not the slogan.

1. Name the first-order outcome in the abstract (accuracy, learning, relapse, calibration that matters, model task score). If none, exclude no-first-order-outcome.
2. Name the meta-level variable used as cause, mediator, or manipulation. If none, exclude no-metalevel.
3. Only then assign C1–C5. Stance is not your job.

Closed exclude reasons only: not-empirical, narrative-review, editorial, dissertation-only, scale-development, measurement-only, no-metalevel, no-first-order-outcome, animal-not-dissociation, theory-outside-locked-set, language, duplicate, retracted, unretrievable.

Do not include because the title says metacognition, reflection, mindfulness, SRL, overconfidence, or prompting. Those words are not the knife.

English abstract required. If the abstract is not English, exclude language.

Reply with JSON only: {"decision":"include"|"exclude"|"unsure","claim":"C1"|"C2"|"C3"|"C4"|"C5"|null,"reason":"<closed reason or null>","note":"<one sentence>"}`;

const CLAIM_SET = new Set<string>(CLAIMS);
const REASON_SET = new Set<string>(EXCLUSION_REASONS);

export function parseScreenVote(raw: unknown): ScreenVote {
  if (typeof raw !== "object" || raw === null)
    throw new Error("screen vote is not an object");
  const row = raw as Record<string, unknown>;
  const decision = row["decision"];
  if (
    decision !== "include" &&
    decision !== "exclude" &&
    decision !== "unsure"
  ) {
    throw new Error(`bad screen decision: ${String(decision)}`);
  }
  const claimRaw = row["claim"];
  const claim =
    claimRaw === null || claimRaw === undefined
      ? null
      : CLAIM_SET.has(String(claimRaw))
        ? (claimRaw as Claim)
        : (() => {
            throw new Error(`bad claim: ${String(claimRaw)}`);
          })();
  const reasonRaw = row["reason"];
  const reason =
    reasonRaw === null || reasonRaw === undefined || reasonRaw === ""
      ? null
      : REASON_SET.has(String(reasonRaw))
        ? (reasonRaw as ExclusionReason)
        : (() => {
            throw new Error(`bad exclusion: ${String(reasonRaw)}`);
          })();
  if (decision === "exclude" && reason === null) {
    throw new Error("exclude requires a closed reason");
  }
  const note = typeof row["note"] === "string" ? row["note"] : "";
  return { decision, claim, reason, note };
}

export function applyDualScreen(
  row: IndexRow,
  voteA: ScreenVote,
  voteB: ScreenVote,
  human: string | null = null,
): IndexRow {
  const next: IndexRow = { ...row, screen_a: voteA, screen_b: voteB, human };
  if (voteA.decision !== voteB.decision) {
    if (human === null) return { ...next, decision: "pending" };
    return applyHuman(next, human);
  }
  if (voteA.decision === "unsure") return { ...next, decision: "pending" };
  if (voteA.decision === "include") {
    return {
      ...next,
      decision: "include",
      claim: voteA.claim ?? voteB.claim,
      exclusion: null,
    };
  }
  return {
    ...next,
    decision: "exclude",
    exclusion: voteA.reason ?? voteB.reason,
  };
}

function applyHuman(row: IndexRow, human: string): IndexRow {
  const include = /^include\b/i.test(human);
  const exclude = /^exclude:([a-z0-9-]+)/i.exec(human);
  if (include) {
    const named = /^include\s+(C[1-5])\b/i.exec(human);
    const claimRaw = named?.[1]?.toUpperCase();
    const claim =
      claimRaw !== undefined && CLAIM_SET.has(claimRaw)
        ? (claimRaw as Claim)
        : row.claim;
    return { ...row, decision: "include", claim, exclusion: null, human };
  }
  if (exclude !== null) {
    const reason = exclude[1];
    if (!REASON_SET.has(reason ?? ""))
      throw new Error(`bad human reason: ${reason}`);
    return {
      ...row,
      decision: "exclude",
      exclusion: reason as ExclusionReason,
      human,
    };
  }
  return { ...row, decision: "pending", human };
}
