import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RecordStore } from "../src/record/store.ts";
import { pickShelfPassage } from "../src/runner/emp6-stores.ts";
import { landMetacognitionShelf, parseShelfJsonl } from "../src/runner/kaya-shelf.ts";
import { KEYS } from "./emp6-day-helpers.ts";

const PRIMER = `Measurement primer

You cannot read this literature without three distinctions, and most of its contradictions dissolve once those distinctions are applied. Bias is not sensitivity. Sensitivity is not efficiency. A judgment of learning is a control act. Nelson and Narens put a meta-level over an object level, and monitoring and control are the two flows between them. Labour-in-vain spends study time for almost no gain. Items dropped because they feel known are the ones that go.
`;

const CLAIMS = `One sentence, five claims

Metacognition changes the nature of thinking itself is used for at least five different claims. They rest on different evidence. A lesion study is not a therapy claim. Monitoring outputs drive what thinking happens next, when they do, and often they do not pay.
`;

describe("the metacognition shelf", () => {
  test("jsonl lines become titled chunks", () => {
    const chunks = parseShelfJsonl(
      `${JSON.stringify({ title: "Measurement primer", text: PRIMER })}\n`,
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.title).toBe("Measurement primer");
  });

  test("lands once; a query picks the matching passage", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kaya-shelf-"));
    try {
      const store = await RecordStore.open(join(dir, "record.ndjson"));
      const n = await landMetacognitionShelf(store, KEYS.privateKey, [
        { title: "Measurement primer", text: PRIMER },
        { title: "One sentence, five claims", text: CLAIMS },
      ]);
      expect(n).toBe(2);
      expect(
        await landMetacognitionShelf(store, KEYS.privateKey, [{ title: "x", text: "y" }]),
      ).toBe(0);
      const picked = pickShelfPassage(store.entries(), "bias sensitivity efficiency Nelson");
      expect(picked).toContain("Measurement primer");
      expect(picked).toContain("Labour-in-vain");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
