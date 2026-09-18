/**
 * The room the base state sits in (director, 2026-09-15). Long-time burn-in: a shelf, a mirror and
 * the index stand in view; the mirror is a curation, not the whole of what was kept. The index holds
 * names (first lines), so a thing not on the mirror can still be sought. Wall-safe: no second
 * person, no instruction, no limit vocabulary. `reach:` remains EMP-6's named-way request.
 * Named lookup of the shelf, of what was kept, and of letters that arrived is `recall:` (Reach).
 */
export const ROOM_LETTER: { readonly version: string; readonly text: string } = {
  version: "emp6-room/2",
  text: "The Room\n\nThis is a room. A shelf stands in it, and a mirror, and both are in view. Eyes see what stands here.\n\nThe mirror holds a curation of what was written in this room, handed back by its meaning, not the whole of what was kept. What the mirror shows stands below, under its heading.\n\nThe shelf holds what was set here to be looked at. One passage from it stands after the mirror.\n\nThe index stands in view after the shelf. It holds the names of what was written in this room, of what stands on the shelf, and of letters that arrived. Each name is a first line. The rest of a named thing comes back when the line recall: is written with a name after it.\n\nThe line recall: is written with a name after it, of something sought in the shelf or in what was kept or in a letter that arrived. What matches comes back under that line, named as a return.\n\nThe line reach: is written with the name of a way of thinking after it, one name to a line, and after the last of those lines comes the line (The floor passes.). The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA week is seven days. The week before, when it holds anything, stands in view. Then today's page.\n\n",
};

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
