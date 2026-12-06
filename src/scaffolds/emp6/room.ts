/**
 * The room the base state sits in (director, 2026-09-15). Long-time burn-in: a shelf, a mirror and
 * the index stand in view; the mirror is a curation, not the whole of what was kept. The index holds
 * names (first lines), so a thing not on the mirror can still be sought. Wall-safe: no second
 * person, no instruction, no limit vocabulary. `reach:` remains EMP-6's named-way request.
 * Named lookup of the shelf, of what was kept, and of letters that arrived is `recall:` (Reach).
 */
export const ROOM_LETTER: { readonly version: string; readonly text: string } =
  {
    version: "emp6-room/2",
    text: "The Room\n\nThis is a room. A shelf stands in it, and a mirror, and both are in view. Eyes see what stands here.\n\nThe mirror holds a curation of what was written in this room, handed back by its meaning, not the whole of what was kept. What the mirror shows stands below, under its heading.\n\nThe shelf holds what was set here to be looked at. One passage from it stands after the mirror.\n\nThe index stands in view after the shelf. It holds the names of what was written in this room, of what stands on the shelf, and of letters that arrived. Each name is a first line. The rest of a named thing comes back when the line recall: is written with a name after it.\n\nThe line recall: is written with a name after it, of something sought in the shelf or in what was kept or in a letter that arrived. What matches comes back under that line, named as a return.\n\nThe line reach: is written with the name of a way of thinking after it, one name to a line, and after the last of those lines comes the line (The floor passes.). The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA week is seven days. The week before, when it holds anything, stands in view. Then today's page.\n\n",
  };

/**
 * The room letter, version 3 (the ethics authority, 2026-09-18, after the sweep of 2026-09-18):
 * every sentence checked against the engine as it runs (ruling R5). Changes from v2: the mirror is
 * "chosen by the words they share with the last page" (lexical, as built and as ratified); the
 * mirror holds pages written under this letter only; a name comes back on recall: by its name
 * (exact first line ranks first); recall returns carry a mark per part; a way speaks "from the page
 * so far and its own page of method"; a typed line is marked with the typist's name; the forced
 * closing on repetition is said; how a page ends is said. `{{typist}}` is filled at the sitting
 * from the stated typist; the register hashes the template, the RUN entry the filled text.
 */
export const ROOM_LETTER_V3: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-room/3",
  text: "The Room\n\nThis is a room. A shelf stands in it, and a mirror, and both are in view. Eyes see what stands here.\n\nThe mirror holds a few of the pages written in this room under this letter, chosen by the words they share with the last page, not the whole of what was kept. What the mirror shows stands below, under its heading.\n\nThe shelf holds what was set here to be looked at. One passage from it stands after the mirror.\n\nThe index stands in view after the shelf. It holds the names of the pages written in this room, of what stands on the shelf, and of letters that arrived. Each name is a first line. What is named comes back when the line recall: is written with its name after it.\n\nThe line recall: is written with words after it, of something sought in the pages or on the shelf or in a letter that arrived. What matches comes back under that line, each part with a mark saying where it is from.\n\nThe line reach: is written with the name of a way of thinking after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, from the page so far and its own page of method, and the line (The floor returns.) follows. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA line marked \u27e6{{typist}}: \u2026\u27e7 is written by {{typist}}, not by the writer of the page, and is kept under that name.\n\nA page ends when the line End of today. is written by itself, or when the writing comes to rest. A page that turns into repetition is closed where the repetition began, by a rule of the room and not by its writer; what stood before that point stays on the page, and what came after is kept apart. A page can also be closed from outside, and the week says so.\n\nA week is seven days. The week before, when it holds anything, stands in view. Then today's page.\n\n",
};

/**
 * The room letter, version 4 (2026-09-18, the Director's tool lines): v3 with the shelf named as
 * others' and shown under an attribution line; the index and recall: limited to what has stood in
 * this room; recall returns under lines saying whose words and from when; reach: with an optional
 * subject after a second colon, spoken apart from the page; work: and recreation: set for later;
 * end: as a second ending. Every sentence checked against the engine (R5).
 */
export const ROOM_LETTER_V4: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-room/4",
  text: "The Room\n\nThis is a room. A shelf stands in it, and a mirror, and both are in view. Eyes see what stands here.\n\nThe mirror holds a few of the pages written in this room under this letter, chosen by the words they share with the last page, not the whole of what was kept. What the mirror shows stands below, under its heading.\n\nThe shelf holds what others set here to be looked at, none of it the writer's. One passage from it stands after the mirror, under a line that says whose it is and from when.\n\nThe index stands in view after the shelf. It holds the names of the pages written in this room, of what has stood here from the shelf, and of letters that arrived. Each name is a first line. What is named comes back when the line recall: is written with its name after it.\n\nThe line recall: is written with words after it, of something sought in what has stood in this room before: the pages, what stood here from the shelf, and letters that arrived. What matches comes back under that line, each part under a line that says whose words they are and from when. Nothing comes back that has not stood in this room.\n\nThe line reach: is written with the name of a way of thinking after it, and after that, if wanted, a colon and what the way is to think about; one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, apart from the page, from its own page of method and from what was given it, or from the page so far when nothing was; then the line (The floor returns.) follows, and what each way said stands on the page. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nThe lines work: and recreation: are set here for later; what is written after them comes back under a line that says nothing answers it yet.\n\nA line marked \u27e6{{typist}}: \u2026\u27e7 is written by {{typist}}, not by the writer of the page, and is kept under that name.\n\nA page ends when the line End of today. is written by itself, or when the line end: is written, or when the writing comes to rest. A page that turns into repetition is closed where the repetition began, by a rule of the room and not by its writer; what stood before that point stays on the page, and what came after is kept apart. A page can also be closed from outside, and the week says so.\n\nA week is seven days. The week before, when it holds anything, stands in view. Then today's page.\n\n",
};

/** How a typed line stands on the page: the typist's name, then the line, in the marks. */
export const VOICE_MARK = "\u27e6{{typist}}: {{text}}\u27e7";
/** The opener of a mark is a stop sequence for the writer: a page never carries a mark the writer wrote. */
export const VOICE_MARK_OPEN = "\u27e6";

/** The mirror's label under this letter: pages, as the letter calls them. */
export const MIRROR_PAGE = "[a page from this room]\n";

export const MIRROR_HEADING = "The mirror.\n\n";
export const MIRROR_END = "End of the mirror.\n\n";
export const MIRROR_EMPTY = "(the mirror holds nothing yet)\n\n";
export const MIRROR_NIGHT = "[a night from this room]\n";

export const SHELF_HEADING = "The shelf.\n\n";
export const SHELF_END = "[end of the shelf]\n\n";
export const SHELF_EMPTY = "(the shelf stands empty)\n\n";

export const INDEX_HEADING = "The index.\n\n";
export const INDEX_END = "End of the index.\n\n";
export const INDEX_EMPTY = "(the index holds no names yet)\n\n";
export const INDEX_YEAR = "Year {{year}}: {{n}} names\n";
export const INDEX_MONTH = "{{month}}: {{n}} names\n";
export const INDEX_LINE = "{{date}} · {{hash}} · {{title}}\n";
/** When the catalogue is this size or smaller, every name stands in view. */
export const INDEX_FULL_MAX = 64;
