/**
 * The EMP-6 interface header, version 1: byte-identical at the head of every prompt, in every mode and
 * in the base state (spec EMP6 §D.1). It teaches reach: by a specimen page; recall:, keep: and unkeep:
 * arrive with version 2, once the index exists (§J.3). Reviewed text; changes only by the director's
 * hand (R1).
 */
export const INTERFACE_HEADER_V1: { readonly version: string; readonly text: string } = {
  version: "emp6-ih/1",
  text: "Working Notebook\n\nIn these pages the thinking is set down as it happens. At any point another way of thinking can be brought in. The line reach: is written with the name of a way after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, from the question alone and without hearing the others. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with everything said in view. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\n",
};

/**
 * IH v2 (director, 2026-09-15): v1 unchanged, then the index's three lines. `reach:` remains the
 * named-way request (EMP-6's mic-pass). Named lookup of what was kept is `recall:` — Reach, one of
 * the EMP-6 stores, as it reads on the page.
 */
export const INTERFACE_HEADER_V2: { readonly version: string; readonly text: string } = {
  version: "emp6-ih/2",
  text:
    INTERFACE_HEADER_V1.text +
    "The line recall: is written with a name after it, of something sought in what was kept. What matches comes back under that line, named as a return, and the thinking goes on with it in view. The line keep: is written under a return that is to be held; the line unkeep: under a return that is to be let go.\n\n",
};

/**
 * IH v3 (the ethics authority, 2026-09-18; ruling R5: checked against the engine). The rubric no
 * longer says a way can be brought in "at any point" (a reach: inside a pass is a stop sequence, and
 * only the block directly above a completed hand-over runs); a way speaks "from the page so far and
 * its own page of method" (the pass prompt carries this header, the way's private header and the
 * page); the thinking goes on "with what each way said" (the join carries each pass's kept text).
 * keep: and unkeep: are not taught, because the sitting does not read them. The specimen is v1's,
 * byte for byte; the recall: paragraph is v2's with "words" for "a name".
 */
export const INTERFACE_HEADER_V3: { readonly version: string; readonly text: string } = {
  version: "emp6-ih/3",
  text: "Working Notebook\n\nIn these pages the thinking is set down as it happens. Other ways of thinking can be brought in at the end of a stretch of thinking: the line reach: is written with the name of a way after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, from the page so far and its own page of method, without hearing the others. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with what each way said in view. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\nThe line recall: is written with words after it, of something sought in what was kept. What matches comes back under that line, named as a return, and the thinking goes on with it in view.\n\n",
};
