import { describe, expect, test } from "bun:test";
import { abstractsFromXml } from "../corpus/tools/pubmed-abstracts.ts";
import {
  openAlexUrl,
  parseArxivAtom,
  parseArxivTotal,
  parseCrossrefWorks,
  parseOpenAlexWorks,
  parsePubmedCount,
  parsePubmedEsummary,
  parsePubmedIdList,
  reconstructOpenAlexAbstract,
} from "../corpus/tools/fetch.ts";

const retrieval = {
  source: "test",
  query: "C3:openalex",
  database: "openalex" as const,
  wave: "wave-1",
};

describe("corpus fetch parsers", () => {
  test("OpenAlex filter= does not use search=", () => {
    const url = openAlexUrl(
      "filter=type:article,title_and_abstract.search:meta-d",
      "*",
      1,
    );
    expect(url).toContain("filter=type");
    expect(url).not.toContain("search=filter");
  });

  test("OpenAlex inverted abstract and DOI", () => {
    const abstract = reconstructOpenAlexAbstract({
      Russian: [0],
      blues: [1],
      reveal: [2],
    });
    expect(abstract).toBe("Russian blues reveal");
    const page = parseOpenAlexWorks(
      {
        results: [
          {
            id: "https://openalex.org/W1",
            title:
              "Russian blues reveal effects of language on color discrimination",
            publication_year: 2007,
            doi: "https://doi.org/10.1073/pnas.0701644104",
            ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/17485611" },
            primary_location: { source: { display_name: "PNAS" } },
            abstract_inverted_index: { Russian: [0], blues: [1] },
          },
        ],
        meta: { next_cursor: "abc", count: 1 },
      },
      retrieval,
    );
    expect(page.hits).toHaveLength(1);
    expect(page.hits[0]?.doi).toBe("10.1073/pnas.0701644104");
    expect(page.hits[0]?.pmid).toBe("17485611");
    expect(page.next).toBe("abc");
  });

  test("Crossref items", () => {
    const page = parseCrossrefWorks(
      {
        message: {
          "total-results": 2,
          items: [
            {
              DOI: "10.1037/0003-066X.34.10.906",
              title: ["Metacognition and cognitive monitoring"],
              issued: { "date-parts": [[1979]] },
              "container-title": ["American Psychologist"],
            },
          ],
        },
      },
      { ...retrieval, database: "crossref" },
    );
    expect(page.hits[0]?.year).toBe(1979);
    expect(page.hits[0]?.venue).toBe("American Psychologist");
  });

  test("PubMed count and arXiv total", () => {
    expect(parsePubmedCount({ esearchresult: { count: "42" } })).toBe(42);
    expect(
      parseArxivTotal("<opensearch:totalResults>17</opensearch:totalResults>"),
    ).toBe(17);
  });

  test("PubMed id list and esummary", () => {
    expect(
      parsePubmedIdList({ esearchresult: { idlist: ["17485611", "x"] } }),
    ).toEqual(["17485611"]);
    const page = parsePubmedEsummary(
      {
        result: {
          uids: ["17485611"],
          "17485611": {
            title: "Russian blues",
            pubdate: "2007 May",
            fulljournalname: "PNAS",
            articleids: [{ idtype: "doi", value: "10.1073/pnas.0701644104" }],
          },
        },
      },
      { ...retrieval, database: "pubmed" },
    );
    expect(page.hits[0]?.doi).toBe("10.1073/pnas.0701644104");
    expect(page.hits[0]?.year).toBe(2007);
  });

  test("PubMed efetch abstracts", () => {
    const map = abstractsFromXml(`<PubmedArticleSet>
<PubmedArticle><MedlineCitation>
<PMID>123</PMID>
<Abstract><AbstractText>Hello world.</AbstractText></Abstract>
</MedlineCitation></PubmedArticle>
</PubmedArticleSet>`);
    expect(map.get("123")).toBe("Hello world.");
  });

  test("arXiv Atom", () => {
    const xml = `<?xml version="1.0"?>
<feed>
<entry>
<title>LLMs cannot self-correct reasoning yet</title>
<id>http://arxiv.org/abs/2310.01798v2</id>
<published>2023-10-03T00:00:00Z</published>
<summary>Intrinsic self-correction degrades GSM8K.</summary>
</entry>
</feed>`;
    const page = parseArxivAtom(xml, { ...retrieval, database: "arxiv" });
    expect(page.hits[0]?.arxiv).toBe("2310.01798v2");
    expect(page.hits[0]?.year).toBe(2023);
  });
});
