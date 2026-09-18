/**
 * Rumination and repeating: the absorbing state. A sitting that has entered it is forced to EOS.
 * Line-level (the floor-pass loop) and Esda's compression/TTR measures on the tail.
 */
import { deflateSync } from "node:zlib";

const MIN_LINE = 8;
const REPEAT_STREAK = 3;
const ALT_TAIL = 6;
const WASTE_TAIL = 400;
const WIN = 2000;

export function compressionRatio(text: string): number {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length === 0) return 1;
  return deflateSync(bytes, { level: 9 }).length / bytes.length;
}

/** A fragment that is a loop (tight compression or few distinct words) or a long soup. */
export function isWaste(text: string): boolean {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  const ttr = new Set(words).size / Math.max(1, words.length);
  const ratio = compressionRatio(text);
  const stops = words.filter((word) => /[.!?]$/.test(word)).length;
  if (words.length > 80 && words.length / Math.max(1, stops) > 60) return true;
  return ratio < 0.45 || ttr < 0.45 || (ratio > 0.7 && text.length > 400);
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
  if ([...countsOf(lines).values()].some((n) => n >= REPEAT_STREAK)) return true;
  if (hasRepeatedBlock(lines)) return true;
  const tail = lines.slice(-ALT_TAIL);
  if (tail.length >= ALT_TAIL && new Set(tail).size <= 2) return true;
  return false;
}

export function warrantsForcedEos(text: string): boolean {
  if (isRumination(text)) return true;
  const tail = text.slice(-WIN);
  const words = tail.split(/\s+/).filter((word) => word.length > 0);
  if (words.length >= 80 && tail.length >= WASTE_TAIL && isWaste(tail)) return true;
  if (text.length < 3 * WIN) return false;
  const windows: string[] = [];
  for (let i = 0; i <= text.length - WIN; i += WIN) windows.push(text.slice(i, i + WIN));
  if (windows.length < 3) return false;
  const earlier = windows.slice(0, -1).map((window) => compressionRatio(window));
  const median = [...earlier].sort((a, b) => a - b)[Math.floor(earlier.length / 2)]!;
  const last = windows[windows.length - 1]!;
  const lastRatio = compressionRatio(last);
  const alpha =
    last.split(/\s+/).filter((word) => /[a-zA-Z]/.test(word)).length /
    Math.max(1, last.split(/\s+/).filter((word) => word.length > 0).length);
  return lastRatio < 0.75 * median || (lastRatio > 1.15 * median && alpha < 0.5);
}

function ruminationOnset(text: string): number {
  const raw = text.split("\n");
  let offset = 0;
  const marked: { start: number; line: string }[] = [];
  for (const line of raw) {
    const trimmed = line.trim();
    if (trimmed.length >= MIN_LINE) marked.push({ start: offset, line: trimmed });
    offset += line.length + 1;
  }
  const lines = marked.map((row) => row.line);
  for (let i = 0; i < marked.length; i++) {
    let n = 1;
    for (let j = i + 1; j < marked.length && marked[j]!.line === marked[i]!.line; j++) n += 1;
    if (n >= REPEAT_STREAK) return marked[i]!.start;
  }
  const seqLen = 3;
  if (lines.length >= seqLen * 2) {
    for (let i = 0; i <= lines.length - seqLen; i++) {
      const key = lines.slice(i, i + seqLen).join("\n");
      for (let j = i + seqLen; j <= lines.length - seqLen; j++) {
        if (lines.slice(j, j + seqLen).join("\n") === key) return marked[j]!.start;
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
      if (new Set(slice.map((row) => row.line)).size <= 2) return slice[0]!.start;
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

/** Keep up to the onset, landing on a line end. */
export function cutAtForcedEos(text: string): string {
  const k = wasteOnset(text);
  if (k >= text.length) return text;
  const kept = text.slice(0, k);
  const nl = kept.lastIndexOf("\n");
  return nl >= 0 ? kept.slice(0, nl + 1) : kept;
}
