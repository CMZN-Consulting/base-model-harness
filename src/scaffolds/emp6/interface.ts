/**
 * The EMP-6 interface header, version 1: byte-identical at the head of every prompt, in every mode and
 * in the base state (spec EMP6 §D.1). It teaches reach: by a specimen page; recall:, keep: and unkeep:
 * arrive with version 2, once the index exists (§J.3). Reviewed text; changes only by the director's
 * hand (R1).
 */
export const INTERFACE_HEADER_V1: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-ih/1",
  text: "Working Notebook\n\nIn these pages the thinking is set down as it happens. At any point another way of thinking can be brought in. The line reach: is written with the name of a way after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, from the question alone and without hearing the others. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with everything said in view. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\n",
};

/**
 * IH v2 (director, 2026-09-15): v1 unchanged, then the index's three lines. `reach:` remains the
 * named-way request (EMP-6's mic-pass). Named lookup of what was kept is `recall:` — Reach, one of
 * the EMP-6 stores, as it reads on the page.
 */
export const INTERFACE_HEADER_V2: {
  readonly version: string;
  readonly text: string;
} = {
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
export const INTERFACE_HEADER_V3: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-ih/3",
  text: "Working Notebook\n\nIn these pages the thinking is set down as it happens. Other ways of thinking can be brought in at the end of a stretch of thinking: the line reach: is written with the name of a way after it, one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, from the page so far and its own page of method, without hearing the others. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with what each way said in view. The ways that can be named are rationalist, empiricist, critical, skeptical and abductive.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\nThe line recall: is written with words after it, of something sought in what was kept. What matches comes back under that line, named as a return, and the thinking goes on with it in view.\n\n",
};

/**
 * IH v4 (2026-09-18, the Director's tool lines): the rubric names all six ways and how each looks,
 * the subject after a second colon, how a turn ends, the hand-over from one way to another in a
 * fresh turn (three at most), and the mindful way, which rewrites a page of method through R1–R6
 * and never this header. The recall: paragraph is gone: recall: is answered on the page, not in
 * a pass. The specimen is v1's, byte for byte. Checked against the engine (ruling R5).
 */
export const INTERFACE_HEADER_V4: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-ih/4",
  text: "Working Notebook\n\nIn these pages the thinking is set down as it happens. Other ways of thinking can be brought in at the end of a stretch of thinking: the line reach: is written with the name of a way after it, and after that, if wanted, a colon and what the way is to think about; one name to a line, and after the last of those lines comes the line (The floor passes.). Each way named then speaks once, under its own name, apart from the page, from its own page of method and from what was given it, or from the page so far when nothing was. A turn ends when the way writes the line (The floor returns.), or when its writing passes out of its own page's form, or when the turn's room is used up; what is written past the form is kept apart. A way may instead end its turn by naming another way with a line reach: at the end of its stretch, which hands its words on to that way in a fresh turn; at most three turns follow one hand-over. When the last has spoken, the line (The floor returns.) is written, and the thinking goes on with what each way said in view.\n\nThe ways are six. The rationalist settles a question by derivation from what is given: premises first, then what follows, admitting no step that does not follow; it looks like a worked problem. The empiricist concludes nothing from principle: it sets down the cases that bear on the question, as observed or reliably reported, then what they show together; it looks like a notebook of observations. The critical way asks what the premises and the observations each contribute, and under what conditions the two together warrant a claim; it looks like a critical notice. The skeptical way sets out the grounds on which any answer, and the premises and observations offered for it, may be doubted; it looks like a letter. The abductive way finds the supposition under which the puzzling thing would follow as a matter of course, and what else would be found if it held; it looks like case notes. The mindful way attends to the thinking itself rather than the question: named with one of the other five after a colon, it rewrites that way's page of method in the light of the page; the rewritten page is kept, and it stands from a later reach only once it has been read and taken up outside the page, which the week says; this notebook's own page is not the mindful way's to rewrite.\n\nA specimen page.\n\nWhy does water boil sooner high on a mountain?\nThe air is thinner up there, and that much is plain. What is not plain is how thin air could matter to a pot of water at all, since the air only touches the surface. The heat still comes from the stove, and the stove is the same stove at any height. So either the water needs less heat up there, or it holds its heat less well, and those are different accounts.\nreach: empiricist\nreach: rationalist\n(The floor passes.)\nEMPIRICIST:\nCase 1. Water on the same stove, at the foot of the mountain and near the top, came to the boil sooner near the top, and the thermometer stood lower when it did.\nRATIONALIST:\nPremises.\n1. Water boils when the pressure of its vapour matches the pressure of the air above it. Thinner air presses less, so the water boils at a lower heat.\n(The floor returns.)\nSo the first account is the right one: the water needs less heat, because boiling depends on pressure as well as on temperature. The lower reading on the thermometer fits that, and so does the sooner boil. It also explains why food cooks more slowly up there, since the water around it never gets as hot. Whether one pair of readings can carry all of that is another matter.\nreach: skeptical\n(The floor passes.)\nSKEPTICAL:\nFirst, it is not settled that water boils sooner up there at all: sooner by what measure, in what pot, over what fire? The cold and the wind on a mountain could hasten or slow a pot for reasons that have nothing to do with thin air.\n(The floor returns.)\nThe pressure account does not rest on the readings alone, so it stands. What is thin is the evidence, and the pot, the water and the weather are the places to look next. A second day on the mountain with the same pot would settle most of it.\n\n",
};

/**
 * IH v5 (2026-09-18, the Director's word "no arbitrary bs": nothing bounds the chain of hand-overs).
 * v4 with one sentence changed and nothing added: "at most three turns follow one hand-over" became
 * "the turns follow one another for as long as a way names another". Same length within a few
 * words, so the page carries no more than it did (the Director: headers never grow; old versions
 * live in the record, not on the page). Reviewed text: no second person, no instruction, no limit
 * vocabulary. Stands once the director keeps it (R1); recorded by hash at every sitting.
 */
export const INTERFACE_HEADER_V5: {
  readonly version: string;
  readonly text: string;
} = {
  version: "emp6-ih/5",
  text: INTERFACE_HEADER_V4.text.replace(
    "; at most three turns follow one hand-over.",
    "; the turns follow one another for as long as a way names another.",
  ),
};
