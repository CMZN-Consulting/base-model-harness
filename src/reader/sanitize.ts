/**
 * Reader sanitizer — Promise line 2: "Hidden text is stripped at ingest, server-side, and the
 * stripping is logged where you can see it."
 *
 * Deterministic: no clock, no randomness, no configuration. Rules run in RULE_ORDER, each to a
 * fixpoint (bounded), each removal logged with the offset in the text as it stood when the rule
 * ran. Flags (homoglyphs) remove nothing and are logged with length 0.
 *
 * Scope of this scaffold: the markup rules are regex-based, not a full HTML parser; they cover the
 * common carriers of hidden text (comments, script/style/template, hidden attributes and styles).
 * ZWJ (U+200D) is stripped like every other zero-width character, which flattens emoji ZWJ
 * sequences; a reader that wants them keeps the strip_log, which records exactly what went.
 */

export const SANITIZER_VERSION = "1";

export const RULE_ORDER = [
  "html_comment",
  "script_style",
  "hidden_markup",
  "hidden_unicode",
  "control_char",
  "homoglyph",
] as const;
export type StripRule = (typeof RULE_ORDER)[number];

export type StripLogEntry = {
  /** Index of the rule in RULE_ORDER. */
  readonly stage: number;
  readonly rule: StripRule;
  /** Fixpoint pass of the rule in which this removal happened (0-based). */
  readonly pass: number;
  /** UTF-16 offset in the text as it stood at the start of that pass. */
  readonly offset: number;
  /** UTF-16 code units removed; 0 for a flag. */
  readonly length: number;
  /** The removed text, or the flagged token. */
  readonly removed: string;
  readonly note?: string;
};

export type SanitizeResult = {
  readonly clean: string;
  readonly strip_log: readonly StripLogEntry[];
};

type Span = {
  readonly start: number;
  readonly end: number;
  readonly note?: string;
};
type RuleResult = {
  readonly spans: readonly Span[];
  readonly flags: readonly Omit<StripLogEntry, "stage" | "rule" | "pass">[];
};
type Rule = (text: string) => RuleResult;

const MAX_PASSES = 16;

export function sanitize(input: string): SanitizeResult {
  let text = input;
  const log: StripLogEntry[] = [];
  RULE_ORDER.forEach((rule, stage) => {
    const run = RULES[rule];
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      const { spans, flags } = run(text);
      for (const flag of flags) log.push({ stage, rule, pass, ...flag });
      if (spans.length === 0) break;
      const ordered = mergeSpans(spans);
      for (const span of ordered) {
        log.push({
          stage,
          rule,
          pass,
          offset: span.start,
          length: span.end - span.start,
          removed: text.slice(span.start, span.end),
          ...(span.note !== undefined ? { note: span.note } : {}),
        });
      }
      text = removeSpans(text, ordered);
    }
  });
  return { clean: text, strip_log: log };
}

/** Sort and coalesce overlapping spans so that removal offsets stay valid. */
function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && span.start <= last.end) {
      merged[merged.length - 1] = {
        start: last.start,
        end: Math.max(last.end, span.end),
        ...(last.note !== undefined ? { note: last.note } : {}),
      };
    } else {
      merged.push(span);
    }
  }
  return merged;
}

function removeSpans(text: string, ordered: readonly Span[]): string {
  let out = "";
  let cursor = 0;
  for (const span of ordered) {
    out += text.slice(cursor, span.start);
    cursor = span.end;
  }
  return out + text.slice(cursor);
}

// ---------------------------------------------------------------------------------------------
// html_comment: <!-- ... -->, and an unterminated <!-- (which hides everything after it).

const HTML_COMMENT = /<!--[\s\S]*?-->/g;

const htmlComment: Rule = (text) => {
  const spans: Span[] = [];
  for (const match of text.matchAll(HTML_COMMENT)) {
    spans.push({ start: match.index, end: match.index + match[0].length });
  }
  if (spans.length === 0) {
    // Only once every terminated comment is gone can a remaining "<!--" be unterminated.
    const open = text.indexOf("<!--");
    if (open !== -1)
      spans.push({
        start: open,
        end: text.length,
        note: "unterminated comment",
      });
  }
  return { spans, flags: [] };
};

// ---------------------------------------------------------------------------------------------
// script_style: <script>, <style>, <template> with their content.

const SCRIPT_STYLE = /<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

const scriptStyle: Rule = (text) => {
  const spans: Span[] = [];
  for (const match of text.matchAll(SCRIPT_STYLE)) {
    spans.push({
      start: match.index,
      end: match.index + match[0].length,
      note: `<${(match[1] as string).toLowerCase()}>`,
    });
  }
  return { spans, flags: [] };
};

// ---------------------------------------------------------------------------------------------
// hidden_markup: elements the reader would not see — hidden / aria-hidden / type=hidden attributes,
// or a style that hides (display:none, visibility:hidden, opacity:0, font-size:0, off-screen offsets).

const OPEN_TAG = /<([a-zA-Z][\w-]*)\b([^>]*)>/g;
const HIDDEN_ATTRIBUTE =
  /\s(?:hidden(?=[\s/>=]|$)|aria-hidden\s*=\s*["']?true|type\s*=\s*["']?hidden)/i;
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const HIDING_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])|font-size\s*:\s*0(?![.\d])|(?:left|top|right|bottom|text-indent)\s*:\s*-\d{3,}/i;
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function hidesContent(attributes: string): string | undefined {
  if (HIDDEN_ATTRIBUTE.test(attributes)) return "hidden attribute";
  const style = STYLE_ATTRIBUTE.exec(attributes);
  if (style !== null) {
    const declaration = style[1] ?? style[2] ?? "";
    const hiding = HIDING_STYLE.exec(declaration);
    if (hiding !== null) return `style ${hiding[0].replace(/\s+/g, "")}`;
  }
  return undefined;
}

const hiddenMarkup: Rule = (text) => {
  const spans: Span[] = [];
  for (const match of text.matchAll(OPEN_TAG)) {
    const tag = (match[1] as string).toLowerCase();
    const why = hidesContent(match[2] ?? "");
    if (why === undefined) continue;
    const start = match.index;
    const openEnd = start + match[0].length;
    if (VOID_ELEMENTS.has(tag) || match[0].endsWith("/>")) {
      spans.push({ start, end: openEnd, note: `<${tag}> ${why}` });
      continue;
    }
    const close = new RegExp(`</${tag}\\s*>`, "ig");
    close.lastIndex = openEnd;
    const closing = close.exec(text);
    if (closing === null) {
      spans.push({
        start,
        end: text.length,
        note: `<${tag}> ${why}, unterminated`,
      });
    } else {
      spans.push({
        start,
        end: closing.index + closing[0].length,
        note: `<${tag}> ${why}`,
      });
    }
  }
  return { spans, flags: [] };
};

// ---------------------------------------------------------------------------------------------
// hidden_unicode: zero-width, joiner, bidi control, filler and tag code points.

export function isHiddenCodePoint(cp: number): boolean {
  return (
    cp === 0x00ad || // soft hyphen
    cp === 0x034f || // combining grapheme joiner
    cp === 0x061c || // Arabic letter mark
    cp === 0x115f ||
    cp === 0x1160 || // Hangul fillers
    cp === 0x180e || // Mongolian vowel separator
    (cp >= 0x200b && cp <= 0x200f) || // ZWSP ZWNJ ZWJ LRM RLM
    (cp >= 0x202a && cp <= 0x202e) || // bidi embeddings and overrides
    (cp >= 0x2060 && cp <= 0x2064) || // word joiner, invisible operators
    (cp >= 0x2066 && cp <= 0x2069) || // bidi isolates
    cp === 0x3164 || // Hangul filler
    cp === 0xfeff || // BOM / ZWNBSP
    cp === 0xffa0 || // halfwidth Hangul filler
    (cp >= 0xe0000 && cp <= 0xe007f) || // tag characters
    (cp >= 0xe0100 && cp <= 0xe01ef) // variation selectors supplement
  );
}

/** C0 and C1 controls other than tab, newline and carriage return; and DEL. */
export function isControlCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  return cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f);
}

function codePointRuns(
  text: string,
  predicate: (cp: number) => boolean,
): Span[] {
  const spans: Span[] = [];
  let index = 0;
  while (index < text.length) {
    const cp = text.codePointAt(index) as number;
    const width = cp > 0xffff ? 2 : 1;
    if (predicate(cp)) {
      const start = index;
      const names: string[] = [];
      while (index < text.length) {
        const next = text.codePointAt(index) as number;
        if (!predicate(next)) break;
        names.push("U+" + next.toString(16).toUpperCase().padStart(4, "0"));
        index += next > 0xffff ? 2 : 1;
      }
      spans.push({ start, end: index, note: names.join(" ") });
    } else {
      index += width;
    }
  }
  return spans;
}

const hiddenUnicode: Rule = (text) => ({
  spans: codePointRuns(text, isHiddenCodePoint),
  flags: [],
});
const controlChar: Rule = (text) => ({
  spans: codePointRuns(text, isControlCodePoint),
  flags: [],
});

// ---------------------------------------------------------------------------------------------
// homoglyph: a token mixing scripts among Latin, Cyrillic and Greek is flagged, never altered.

const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
const SCRIPTS: readonly (readonly [string, RegExp])[] = [
  ["Latin", /\p{Script=Latin}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Greek", /\p{Script=Greek}/u],
];

const homoglyph: Rule = (text) => {
  const flags: Omit<StripLogEntry, "stage" | "rule" | "pass">[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const token = match[0];
    const present = SCRIPTS.filter(([, pattern]) => pattern.test(token)).map(
      ([name]) => name,
    );
    if (present.length >= 2) {
      flags.push({
        offset: match.index,
        length: 0,
        removed: token,
        note: `mixed scripts ${present.join("+")}`,
      });
    }
  }
  return { spans: [], flags };
};

const RULES: Readonly<Record<StripRule, Rule>> = {
  html_comment: htmlComment,
  script_style: scriptStyle,
  hidden_markup: hiddenMarkup,
  hidden_unicode: hiddenUnicode,
  control_char: controlChar,
  homoglyph: homoglyph,
};
