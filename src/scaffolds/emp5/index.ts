/**
 * The EMP-5 scaffold set: six frames, each versioned and hashed (I4). The register pins every
 * frame's hash to its version, so a change to any model-facing string without a new version and a
 * new disclosed hash fails its test. The lane hash is the set's own scaffold hash (X6).
 */
import { canonicalize, sha256Hex } from "../../record/canonical.ts";
import { E1_RATIONALIST } from "./e1-rationalist.ts";
import { E2_EMPIRICIST } from "./e2-empiricist.ts";
import { E3_CRITICAL } from "./e3-critical.ts";
import { E4_SKEPTICAL } from "./e4-skeptical.ts";
import {
  frameHash,
  type AnswerFrame,
  type EFrame,
  type Frame,
  type FrameId,
} from "./frame.ts";
import { M1_DIVERGENCE } from "./m1-divergence.ts";
import { S0_CONTROL } from "./s0-control.ts";

export const E_FRAMES: readonly EFrame[] = [
  E1_RATIONALIST,
  E2_EMPIRICIST,
  E3_CRITICAL,
  E4_SKEPTICAL,
];
export { M1_DIVERGENCE, S0_CONTROL };
export const CONTROL_FRAME: AnswerFrame = S0_CONTROL;

export const EMP5_FRAMES: readonly Frame[] = [
  ...E_FRAMES,
  M1_DIVERGENCE,
  S0_CONTROL,
];

export type RegisterLine = {
  readonly id: FrameId;
  readonly version: string;
  readonly hash: string;
};

/** Disclosed: the version and SHA-256 of every frame, as reviewed. */
export const EMP5_REGISTER: readonly RegisterLine[] = [
  {
    id: "E1",
    version: "emp5-e1/1",
    hash: "670a36bd892bc41580185fa6357ec9e6c653c61e433e532868398f2f2d211924",
  },
  {
    id: "E2",
    version: "emp5-e2/1",
    hash: "1cc04c807ff20b8ee6cea2c0b3e92b52a72b457581908d82ff989ebd4747f69d",
  },
  {
    id: "E3",
    version: "emp5-e3/1",
    hash: "efc3c0e165a8970b366b8ab4778b9b55e63707ff72d5949cdff8535084c2893e",
  },
  {
    id: "E4",
    version: "emp5-e4/1",
    hash: "4f2f544f099d9ffbe67ddb5a8e8762e33d6c24b2e8552e5bbab4a8e163468923",
  },
  {
    id: "M1",
    version: "emp5-m1/1",
    hash: "e8ca598808ddefc08932ab01697dabb4da7577406a1d60651580d48742878d9b",
  },
  {
    id: "S0",
    version: "emp5-s0/1",
    hash: "105ca3109d1af65fae1a352001fcc5e45554d040d739959c2e6840c63d24af23",
  },
];

export function registerOf(frames: readonly Frame[]): readonly RegisterLine[] {
  return frames.map((frame) => ({
    id: frame.id,
    version: frame.version,
    hash: frameHash(frame),
  }));
}

/** The lane's scaffold hash (X6): SHA-256 over the canonical register of the frames it runs. */
export function laneHash(frames: readonly Frame[]): string {
  return sha256Hex(canonicalize(registerOf(frames)));
}
