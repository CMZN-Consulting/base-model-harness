import type { RetrievalPolicy } from "../../sampler/scaffold.ts";

/** Every EMP-5 frame retrieves nothing from the record (I4 disclosure; X4, X7). */
export const EMP5_RETRIEVAL_POLICY: RetrievalPolicy = {
  version: "emp5-none/1",
  description:
    "Nothing is retrieved into an EMP-5 prompt. An E-pass and the single-pass control see their frame and the question. M1 sees its frame, the question and the four E-pass texts of its own run, read verbatim from the record.",
};
