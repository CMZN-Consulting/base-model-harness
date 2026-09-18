/**
 * How Reach reads on the page: named recall of what the record already holds (spec EMP6 §J.3, §K).
 * The request line is `recall:`; `reach:` stays the named-way mic-pass. Reviewed wrappers; no
 * instruction, no second person, no limit vocabulary.
 */
export const RECALL_LINE = /^recall:\s*(.+?)\s*$/i;
export const RECALL_HEAD = "[recalled: ";
export const RECALL_TAIL = "]";
export const RECALL_END = "[end of recall]";
export const RECALL_EMPTY = "(nothing kept matches that yet)";
export const RECALL_SEP = "\n---\n";
