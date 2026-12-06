/**
 * Rumination and repeating: the absorbing state. A page that has entered it is closed where the
 * repetition began. Line-level (the same line again and again, a copied block, a two-form tail) and,
 * on the tail of the page, the reference lab's compression / type-token measures.
 *
 * Calibrated 2026-09-18 (ruling R6, after six of nine sittings were closed by this rule) against
 * ordinary prose the harness holds — the room letters, the interface headers, the README, the shelf —
 * measured at 400 to 2,000 characters: deflate ratio 0.437–0.720, type-token ratio 0.458–0.896,
 * words per sentence end up to 90 (lists). Loops sit far below: a line repeated six times deflates
 * to 0.165 with a type-token ratio of 0.133. The thresholds below leave a margin on both sides and
 * `test/waste.test.ts` pins them on that corpus. The former "high-entropy soup" rule
 * (ratio > 0.7) was removed: random letters deflate to about 0.65 at these lengths, below ordinary
 * README prose, so the rule could only ever catch prose; a column of signs is caught by the share
 * of words that carry a letter.
 */
import { deflateSync } from "node:zlib";

const MIN_LINE = 8;
const REPEAT_STREAK = 3;
const ALT_TAIL = 6;
const WASTE_TAIL = 400;
const WIN = 2000;

/** A tight loop deflates far below prose (prose ≥ 0.437 measured; six repeats 0.165). */
export const RATIO_LOOP = 0.35;
/** A loop's type-token ratio on ≥ 80 words (prose ≥ 0.458 measured; six repeats 0.133). */
export const TTR_LOOP = 0.36;
/** Fewer than half the words carry a letter: a column of signs. */
export const ALPHA_SIGNS = 0.5;
/** A long run with no sentence end at all. */
export const RUN_ON_WORDS = 150;

export function compressionRatio(text: string): number {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length === 0) return 1;
  return deflateSync(bytes, { level: 9 }).length / bytes.length;
}

const wordsOf = (text: string): readonly string[] =>
  text.split(/\s+/).filter((word) => word.length > 0);

/** The share of words that carry a letter of any script. */
export function alphaShare(words: readonly string[]): number {
  if (words.length === 0) return 1;
  return words.filter((word) => /\p{L}/u.test(word)).length / words.length;
}

/** A fragment that is a loop (tight compression or few distinct words), a column of signs, or a run-on. */
export function isWaste(text: string): boolean {
  const words = wordsOf(text);
  const ttr = new Set(words).size / Math.max(1, words.length);
  const ratio = compressionRatio(text);
  const stops = words.filter((word) => /[.!?]$/.test(word)).length;
  if (words.length >= RUN_ON_WORDS && stops === 0) return true;
  if (words.length >= 80 && alphaShare(words) < ALPHA_SIGNS) return true;
  return ratio < RATIO_LOOP || ttr < TTR_LOOP;
}

function substantialLines(text: string): readonly string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= MIN_LINE);
}

function countsOf(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

function hasRepeatedBlock(lines: readonly string[], seqLen = 3): boolean {
  if (lines.length < seqLen * 2) return false;
  for (let i = 0; i <= lines.length - seqLen; i++) {
    const key = lines.slice(i, i + seqLen).join("\n");
    for (let j = i + seqLen; j <= lines.length - seqLen; j++) {
      if (lines.slice(j, j + seqLen).join("\n") === key) return true;
    }
  }
  return false;
}

/** Same line three times, a copied block, or a short tail that only has two forms. */
export function isRumination(text: string): boolean {
  const lines = substantialLines(text);
  if (lines.length < REPEAT_STREAK) return false;
  const last = lines[lines.length - 1]!;
  let streak = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === last) streak += 1;
    else break;
  }
  if (streak >= REPEAT_STREAK) return true;
  if ([...countsOf(lines).values()].some((n) => n >= REPEAT_STREAK))
    return true;
  if (hasRepeatedBlock(lines)) return true;
  const tail = lines.slice(-ALT_TAIL);
  if (tail.length >= ALT_TAIL && new Set(tail).size <= 2) return true;
  return false;
}

export function warrantsForcedEos(text: string): boolean {
  if (isRumination(text)) return true;
  const tail = text.slice(-WIN);
  const words = wordsOf(tail);
  if (words.length >= 80 && tail.length >= WASTE_TAIL && isWaste(tail))
    return true;
  if (text.length < 3 * WIN) return false;
  const windows: string[] = [];
  for (let i = 0; i <= text.length - WIN; i += WIN)
    windows.push(text.slice(i, i + WIN));
  if (windows.length < 3) return false;
  const earlier = windows
    .slice(0, -1)
    .map((window) => compressionRatio(window));
  const median = [...earlier].sort((a, b) => a - b)[
    Math.floor(earlier.length / 2)
  ]!;
  const last = windows[windows.length - 1]!;
  const lastRatio = compressionRatio(last);
  const alpha = alphaShare(wordsOf(last));
  return (
    lastRatio < 0.75 * median ||
    (lastRatio > 1.15 * median && alpha < ALPHA_SIGNS)
  );
}

function ruminationOnset(text: string): number {
  const raw = text.split("\n");
  let offset = 0;
  const marked: { start: number; line: string }[] = [];
  for (const line of raw) {
    const trimmed = line.trim();
    if (trimmed.length >= MIN_LINE)
      marked.push({ start: offset, line: trimmed });
    offset += line.length + 1;
  }
  const lines = marked.map((row) => row.line);
  for (let i = 0; i < marked.length; i++) {
    let n = 1;
    for (
      let j = i + 1;
      j < marked.length && marked[j]!.line === marked[i]!.line;
      j++
    )
      n += 1;
    if (n >= REPEAT_STREAK) return marked[i]!.start;
  }
  const seqLen = 3;
  if (lines.length >= seqLen * 2) {
    for (let i = 0; i <= lines.length - seqLen; i++) {
      const key = lines.slice(i, i + seqLen).join("\n");
      for (let j = i + seqLen; j <= lines.length - seqLen; j++) {
        if (lines.slice(j, j + seqLen).join("\n") === key)
          return marked[j]!.start;
      }
    }
  }
  const seen = new Map<string, number[]>();
  for (const row of marked) {
    const at = seen.get(row.line) ?? [];
    at.push(row.start);
    seen.set(row.line, at);
    if (at.length === REPEAT_STREAK) return at[1]!;
  }
  if (marked.length >= ALT_TAIL) {
    for (let i = 0; i <= marked.length - ALT_TAIL; i++) {
      const slice = marked.slice(i, i + ALT_TAIL);
      if (new Set(slice.map((row) => row.line)).size <= 2)
        return slice[0]!.start;
    }
  }
  return text.length;
}

/** Character offset where the repetition began; the whole text when it has not. */
export function wasteOnset(text: string): number {
  if (!warrantsForcedEos(text)) return text.length;
  let pos = 0;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    pos += line.length + (i === lines.length - 1 ? 0 : 1);
    const prefix = text.slice(0, pos);
    if (!warrantsForcedEos(prefix)) continue;
    const at = ruminationOnset(prefix);
    if (at < prefix.length) return at;
    const head = substantialLines(prefix);
    if (head.length >= REPEAT_STREAK) {
      const last = head[head.length - REPEAT_STREAK]!;
      const idx = prefix.lastIndexOf(last);
      if (idx > 0) return idx;
    }
    return 0;
  }
  return 0;
}

/**
 * The onset within the writer's own stretch: the page before `from` was not written by the writer
 * in this burst (typed lines, returns, earlier bursts), so a cut never lands before it. A copy of
 * what stood before the burst began is repetition that began in the burst.
 */
export function wasteOnsetFrom(text: string, from: number): number {
  const onset = wasteOnset(text);
  return Math.max(from, Math.min(onset, text.length));
}

/** Keep up to the onset, landing on a line end. */
export function cutAtForcedEos(text: string): string {
  const k = wasteOnset(text);
  if (k >= text.length) return text;
  const kept = text.slice(0, k);
  const nl = kept.lastIndexOf("\n");
  return nl >= 0 ? kept.slice(0, nl + 1) : kept;
}

/** Keep up to the onset within the writer's stretch, landing on a line end at or after `from`. */
export function cutAtForcedEosFrom(text: string, from: number): string {
  const k = wasteOnsetFrom(text, from);
  if (k >= text.length) return text;
  const kept = text.slice(0, k);
  const nl = kept.lastIndexOf("\n");
  return nl >= from ? kept.slice(0, nl + 1) : kept.slice(0, from);
}
