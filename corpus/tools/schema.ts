/** Types for the claim-complete corpus. Keep in lockstep with exclusion-vocabulary.json and the protocol in endurance-desk-docs basemodel/metacognition/PROTOCOL.md. */

export const CLAIMS = ["C1", "C2", "C3", "C4", "C5"] as const;
export type Claim = (typeof CLAIMS)[number];

export const DECISIONS = [
  "include",
  "exclude",
  "umbrella-covered",
  "pending",
  "retired",
] as const;
export type Decision = (typeof DECISIONS)[number];

export const STANCES = ["for", "against", "mixed", "null", "methods"] as const;
export type Stance = (typeof STANCES)[number];

export const EXCLUSION_REASONS = [
  "not-empirical",
  "narrative-review",
  "editorial",
  "dissertation-only",
  "scale-development",
  "measurement-only",
  "no-metalevel",
  "no-first-order-outcome",
  "animal-not-dissociation",
  "theory-outside-locked-set",
  "language",
  "duplicate",
  "retracted",
  "unretrievable",
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export const DATABASES = [
  "openalex",
  "crossref",
  "pubmed",
  "arxiv",
  "artifact",
  "snowball",
  "dump",
] as const;
export type Database = (typeof DATABASES)[number];

export type Retrieval = {
  readonly source: string;
  readonly query: string;
  readonly database: Database | string;
  readonly wave: string;
};

export type ScreenVote = {
  readonly decision: "include" | "exclude" | "unsure";
  readonly claim: Claim | null;
  readonly reason: ExclusionReason | null;
  readonly note: string;
};

export type IndexRow = {
  readonly id: string;
  readonly doi: string | null;
  readonly pmid: string | null;
  readonly openalex: string | null;
  readonly arxiv: string | null;
  readonly title: string;
  readonly year: number | null;
  readonly venue: string | null;
  readonly abstract?: string | null;
  readonly retrieval: readonly Retrieval[];
  readonly decision: Decision;
  readonly claim: Claim | null;
  readonly claim2: Claim | null;
  readonly stance: Stance | null;
  readonly exclusion: ExclusionReason | null;
  readonly v0_key: string | null;
  readonly v0_id: string | null;
  readonly v0_mod?: string | null;
  readonly v0_tier?: number | null;
  readonly screen_a: ScreenVote | null;
  readonly screen_b: ScreenVote | null;
  readonly human: string | null;
  readonly umbrella: string | null;
  readonly dossier: string | null;
};

export type Hit = {
  readonly doi: string | null;
  readonly pmid: string | null;
  readonly openalex: string | null;
  readonly arxiv: string | null;
  readonly title: string;
  readonly year: number | null;
  readonly venue: string | null;
  readonly abstract: string | null;
  readonly retrieval: Retrieval;
};

export type QueryFile = {
  readonly claim: Claim;
  readonly database: Database;
  readonly path: string;
  readonly query: string;
  readonly lines: readonly string[];
};
