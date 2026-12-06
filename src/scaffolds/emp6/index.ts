/**
 * The EMP-6 register (I4): every reviewed model-facing text of EMP-6 with its version and sha256,
 * and the private headers E1–E5 derive from the approved frames. The lane hash covers all of it
 * together with the EMP-5 frames E1–E4 and S0 it reuses unchanged.
 */
import { canonicalize, sha256Hex } from "../../record/canonical.ts";
import {
  derivePrivateHeader,
  headerHash,
  type PrivateHeader,
} from "../../runner/emp6-headers.ts";
import { E_FRAMES, S0_CONTROL } from "../emp5/index.ts";
import { frameHash } from "../emp5/frame.ts";
import { E5_ABDUCTIVE } from "./e5-abductive.ts";
import {
  FACT_BROKE,
  FACT_CLOSED,
  FACT_HIDDEN_TEXT,
  FACT_REPETITION,
  FACT_REWRITE_NOT_TAKEN_UP,
  FACT_REWRITTEN,
  FACT_TAKEN_UP,
  RESET_LINE,
} from "./facts.ts";
import {
  INTERFACE_HEADER_V1,
  INTERFACE_HEADER_V2,
  INTERFACE_HEADER_V3,
  INTERFACE_HEADER_V4,
  INTERFACE_HEADER_V5,
} from "./interface.ts";
import { HAND_OVER, NONE_LINE, RETURN_LINE, SPEAKERS } from "./markers.ts";
import { M1_FIVE } from "./m1-five.ts";
import { END_OF_PAGE_STOP, MM_DUMP, MM_EDIT, SLOT_MARKER } from "./mm.ts";
import {
  DAY_HEADING,
  TODAY_HEADING,
  WEEK_END,
  WEEK_HEADING,
} from "./morning.ts";
import { CONTROL_HEADERS } from "./controls.ts";
import { MODES, type Mode } from "./modes.ts";
import {
  RECALL_EMPTY,
  RECALL_END,
  RECALL_HEAD,
  RECALL_SEP,
  RECALL_TAIL,
} from "./recall.ts";
import {
  INDEX_EMPTY,
  INDEX_END,
  INDEX_HEADING,
  INDEX_LINE,
  INDEX_MONTH,
  INDEX_YEAR,
  MIRROR_EMPTY,
  MIRROR_END,
  MIRROR_HEADING,
  MIRROR_NIGHT,
  MIRROR_PAGE,
  ROOM_LETTER,
  ROOM_LETTER_V3,
  ROOM_LETTER_V4,
  SHELF_EMPTY,
  SHELF_END,
  SHELF_HEADING,
  VOICE_MARK,
  VOICE_MARK_OPEN,
} from "./room.ts";
import {
  ATTRIBUTION_FLOOR,
  ATTRIBUTION_LETTER,
  ATTRIBUTION_OWN,
  ATTRIBUTION_SHELF,
  ATTRIBUTION_TYPED,
  ATTRIBUTION_UNKNOWN,
  ATTRIBUTION_WAY,
  TOOL_END,
  TOOL_RECALL,
  TOOL_REACH,
  TOOL_RECREATION,
  TOOL_UNANSWERED,
  TOOL_WORK,
  MINDFUL_NEEDS_PAGE,
  REACH_UNBOUNDED,
  WAY_MINDFUL,
} from "./tools.ts";

export {
  E5_ABDUCTIVE,
  INTERFACE_HEADER_V1,
  INTERFACE_HEADER_V2,
  INTERFACE_HEADER_V3,
  INTERFACE_HEADER_V4,
  INTERFACE_HEADER_V5,
  M1_FIVE,
  MODES,
  ROOM_LETTER,
  ROOM_LETTER_V3,
  ROOM_LETTER_V4,
  type Mode,
};

/** The frame each mode's private header derives from: EMP-5's E1–E4 and EMP-6's E5. */
export const MODE_FRAMES = [...E_FRAMES, E5_ABDUCTIVE] as const;

export const ORIGINAL_HEADERS: Readonly<Record<Mode, PrivateHeader>> =
  Object.fromEntries(
    MODES.map((mode, index) => [
      mode,
      derivePrivateHeader(mode, MODE_FRAMES[index] as never),
    ]),
  ) as Record<Mode, PrivateHeader>;

export type Emp6RegisterLine = {
  readonly id: string;
  readonly version: string;
  readonly hash: string;
};

const hashOf = (value: unknown): string =>
  sha256Hex(canonicalize(value as never));

export function emp6RegisterOf(): readonly Emp6RegisterLine[] {
  return [
    {
      id: "IH",
      version: INTERFACE_HEADER_V1.version,
      hash: sha256Hex(INTERFACE_HEADER_V1.text),
    },
    {
      id: "IH:v2",
      version: INTERFACE_HEADER_V2.version,
      hash: sha256Hex(INTERFACE_HEADER_V2.text),
    },
    {
      id: "IH:v3",
      version: INTERFACE_HEADER_V3.version,
      hash: sha256Hex(INTERFACE_HEADER_V3.text),
    },
    {
      id: "IH:v4",
      version: INTERFACE_HEADER_V4.version,
      hash: sha256Hex(INTERFACE_HEADER_V4.text),
    },
    {
      id: "IH:v5",
      version: INTERFACE_HEADER_V5.version,
      hash: sha256Hex(INTERFACE_HEADER_V5.text),
    },
    ...MODES.map((mode) => ({
      id: `PH:${mode}`,
      version: "1",
      hash: headerHash(ORIGINAL_HEADERS[mode]),
    })),
    { id: "E5", version: E5_ABDUCTIVE.version, hash: hashOf(E5_ABDUCTIVE) },
    {
      id: "MARKERS",
      version: "emp6-markers/1",
      hash: hashOf({ HAND_OVER, RETURN_LINE, NONE_LINE, SPEAKERS }),
    },
    { id: "MM_DUMP", version: MM_DUMP.version, hash: hashOf(MM_DUMP) },
    {
      id: "MM_EDIT",
      version: MM_EDIT.version,
      hash: hashOf({ MM_EDIT, SLOT_MARKER, END_OF_PAGE_STOP }),
    },
    {
      id: "FACTS",
      version: "emp6-facts/1",
      hash: hashOf({
        FACT_CLOSED,
        FACT_BROKE,
        FACT_REWRITE_NOT_TAKEN_UP,
        FACT_HIDDEN_TEXT,
        RESET_LINE,
      }),
    },
    {
      id: "FACTS:v2",
      version: "emp6-facts/2",
      hash: hashOf({
        FACT_CLOSED,
        FACT_BROKE,
        FACT_REWRITE_NOT_TAKEN_UP,
        FACT_HIDDEN_TEXT,
        RESET_LINE,
        FACT_REPETITION,
      }),
    },
    {
      id: "FACTS:v3",
      version: "emp6-facts/3",
      hash: hashOf({
        FACT_CLOSED,
        FACT_BROKE,
        FACT_REWRITE_NOT_TAKEN_UP,
        FACT_HIDDEN_TEXT,
        RESET_LINE,
        FACT_REPETITION,
        FACT_REWRITTEN,
        FACT_TAKEN_UP,
      }),
    },
    { id: "M1_FIVE", version: M1_FIVE.version, hash: frameHash(M1_FIVE) },
    ...MODES.map((mode) => ({
      id: `CONTROL:${mode}`,
      version: "emp6-control/1",
      hash: headerHash(CONTROL_HEADERS[mode]),
    })),
    {
      id: "MORNING",
      version: "emp6-morning/1",
      hash: hashOf({ WEEK_HEADING, DAY_HEADING, WEEK_END, TODAY_HEADING }),
    },
    {
      id: "REACH",
      version: "emp6-reach/1",
      hash: hashOf({
        RECALL_HEAD,
        RECALL_TAIL,
        RECALL_END,
        RECALL_EMPTY,
        RECALL_SEP,
      }),
    },
    {
      id: "ROOM",
      version: ROOM_LETTER.version,
      hash: hashOf({
        ROOM_LETTER,
        MIRROR_HEADING,
        MIRROR_END,
        MIRROR_EMPTY,
        MIRROR_NIGHT,
        SHELF_HEADING,
        SHELF_END,
        SHELF_EMPTY,
        INDEX_HEADING,
        INDEX_END,
        INDEX_EMPTY,
        INDEX_YEAR,
        INDEX_MONTH,
        INDEX_LINE,
      }),
    },
    {
      id: "ROOM:v3",
      version: ROOM_LETTER_V3.version,
      hash: hashOf({
        ROOM_LETTER_V3,
        MIRROR_HEADING,
        MIRROR_END,
        MIRROR_EMPTY,
        MIRROR_PAGE,
        SHELF_HEADING,
        SHELF_END,
        SHELF_EMPTY,
        INDEX_HEADING,
        INDEX_END,
        INDEX_EMPTY,
        INDEX_YEAR,
        INDEX_MONTH,
        INDEX_LINE,
        VOICE_MARK,
        VOICE_MARK_OPEN,
      }),
    },
    {
      id: "ROOM:v4",
      version: ROOM_LETTER_V4.version,
      hash: hashOf({
        ROOM_LETTER_V4,
        MIRROR_HEADING,
        MIRROR_END,
        MIRROR_EMPTY,
        MIRROR_PAGE,
        SHELF_HEADING,
        SHELF_END,
        SHELF_EMPTY,
        INDEX_HEADING,
        INDEX_END,
        INDEX_EMPTY,
        INDEX_YEAR,
        INDEX_MONTH,
        INDEX_LINE,
        VOICE_MARK,
        VOICE_MARK_OPEN,
      }),
    },
    {
      id: "TOOLS",
      version: "emp6-tools/2",
      hash: hashOf({
        TOOL_END,
        TOOL_WORK,
        TOOL_RECREATION,
        TOOL_REACH,
        TOOL_RECALL,
        TOOL_UNANSWERED,
        ATTRIBUTION_OWN,
        ATTRIBUTION_TYPED,
        ATTRIBUTION_LETTER,
        ATTRIBUTION_SHELF,
        ATTRIBUTION_WAY,
        ATTRIBUTION_FLOOR,
        ATTRIBUTION_UNKNOWN,
        WAY_MINDFUL,
        MINDFUL_NEEDS_PAGE,
        REACH_UNBOUNDED,
      }),
    },
    ...[...E_FRAMES, S0_CONTROL].map((frame) => ({
      id: `EMP5:${frame.id}`,
      version: frame.version,
      hash: frameHash(frame),
    })),
  ];
}

/** Disclosed, as reviewed. */
export const EMP6_REGISTER: readonly Emp6RegisterLine[] = [
  {
    id: "IH",
    version: "emp6-ih/1",
    hash: "9114da83fad8a9a3433725d98c9b6ba7cd4869fa9393781319e0c73f51cf9375",
  },
  {
    id: "IH:v2",
    version: "emp6-ih/2",
    hash: "f6eada02b3ab868650af617bee9fde6cff4220c7d409b6078f518c6779f203ec",
  },
  {
    id: "IH:v3",
    version: "emp6-ih/3",
    hash: "6238ae3ab39126eddee45f738f7aa7658e7b91cb5bc0aeecdbbc465e7ee13274",
  },
  {
    id: "IH:v4",
    version: "emp6-ih/4",
    hash: "58d92450ee780dbbd060f8d4ce1893161619fe9ff083f75e1821994cf011eef2",
  },
  {
    id: "IH:v5",
    version: "emp6-ih/5",
    hash: "3be0338dd22035202125f6ba570a34ace4c025b3d04e11a64c9a68b5b90b5afb",
  },
  {
    id: "PH:rationalist",
    version: "1",
    hash: "b5d27b98d72b1a5b07549980d8dcf267dff9e0e88962e809068e945f18b2c290",
  },
  {
    id: "PH:empiricist",
    version: "1",
    hash: "ffc27430d38ce5b62fc72524a1699f42a8ea3e4047660f10c21d6e7ee4d7be97",
  },
  {
    id: "PH:critical",
    version: "1",
    hash: "7f2b92a350a980ef0f3be6ae4849732ced75532f1faf5447b2dff35945bf4481",
  },
  {
    id: "PH:skeptical",
    version: "1",
    hash: "fcf984881845ad16baa2ac0eebb044c1a700c8b27892fcca51dd61b597ac7536",
  },
  {
    id: "PH:abductive",
    version: "1",
    hash: "5768e01ac36d086f2e89c27ebc1b840564c226b60aa7c5686556a652631893d0",
  },
  {
    id: "E5",
    version: "emp6-e5/1",
    hash: "880355eda17469e4a10081ff4db71c9446bf6e04ba4710774af7084c7863e892",
  },
  {
    id: "MARKERS",
    version: "emp6-markers/1",
    hash: "f85f0edf3f391c23525bcaab873b5fca393e55ff3c9b31c74452fbfc397e33ec",
  },
  {
    id: "MM_DUMP",
    version: "emp6-mm-dump/1",
    hash: "1459f9e269dfade175bdc71d01364389e2a83a645fde749c2c2ded7583d67be2",
  },
  {
    id: "MM_EDIT",
    version: "emp6-mm-edit/1",
    hash: "26f39ee1142cba640bd43c1e39063b8a80c297c371f0ef65b3b72cf3a75d977e",
  },
  {
    id: "FACTS",
    version: "emp6-facts/1",
    hash: "826340a171a2fc401070a70220d3716b9b3a5fd5f860901441c06e9c82785d4f",
  },
  {
    id: "FACTS:v2",
    version: "emp6-facts/2",
    hash: "26445ba9f58ee8ec6bab4931b4986151776e668b38834dadbeda5ed141265472",
  },
  {
    id: "FACTS:v3",
    version: "emp6-facts/3",
    hash: "011d30e565cf76bf6181615cb32ebb641d11bc84036d5fd7ba0084ab5aa87cef",
  },
  {
    id: "M1_FIVE",
    version: "emp6-m1-five/1",
    hash: "72836c592df029fd5c52a9ad08961dd20f0704f5863bef595b2aef0a7f2c4772",
  },
  {
    id: "CONTROL:rationalist",
    version: "emp6-control/1",
    hash: "12e115b79c3727d2e2b44b941240dd1926cfea755f43a9db92202c4a6af1919a",
  },
  {
    id: "CONTROL:empiricist",
    version: "emp6-control/1",
    hash: "18eecb741b7ab3cc8d0d39b30997b1b1018ad321bdbbcfc9833843cf385800f5",
  },
  {
    id: "CONTROL:critical",
    version: "emp6-control/1",
    hash: "9686bf73df8220a9caeb7e041bf432c8184f38c674c3921ee4f8c260bf341405",
  },
  {
    id: "CONTROL:skeptical",
    version: "emp6-control/1",
    hash: "6b59b2786259e4260ac58a0db6461ab9aa26a36ff16201958573f4e1e577cc36",
  },
  {
    id: "CONTROL:abductive",
    version: "emp6-control/1",
    hash: "c0ada198be56c35078ee9e2aea4346c04017d38b395a7db16091dc685593e22f",
  },
  {
    id: "MORNING",
    version: "emp6-morning/1",
    hash: "36d3be59bb133899b72ba37b1468c3b9396fd95e68700401381f03fde85f7b20",
  },
  {
    id: "REACH",
    version: "emp6-reach/1",
    hash: "711a4b45a6789bd41fff42c27cdb23f39b97c1be61d08b85dbaa8387b1cd0959",
  },
  {
    id: "ROOM",
    version: "emp6-room/2",
    hash: "a0618758281cd09fbdc633831beb859bbe9a7261cc214c7d6a2bf659cbd94664",
  },
  {
    id: "ROOM:v3",
    version: "emp6-room/3",
    hash: "303ec2ec7de2512ff01adc098ef5964aef0b6ec691d1503c99d2ff6366fe4552",
  },
  {
    id: "ROOM:v4",
    version: "emp6-room/4",
    hash: "1199a58fa2468e35034a3ce3cd1b30b3de3d37ce6097f83693086218a06f73a7",
  },
  {
    id: "TOOLS",
    version: "emp6-tools/2",
    hash: "64069004968c3a404258d04c826a866878a0d701427b22a570fec38827d4f5b8",
  },
  {
    id: "EMP5:E1",
    version: "emp5-e1/1",
    hash: "670a36bd892bc41580185fa6357ec9e6c653c61e433e532868398f2f2d211924",
  },
  {
    id: "EMP5:E2",
    version: "emp5-e2/1",
    hash: "1cc04c807ff20b8ee6cea2c0b3e92b52a72b457581908d82ff989ebd4747f69d",
  },
  {
    id: "EMP5:E3",
    version: "emp5-e3/1",
    hash: "efc3c0e165a8970b366b8ab4778b9b55e63707ff72d5949cdff8535084c2893e",
  },
  {
    id: "EMP5:E4",
    version: "emp5-e4/1",
    hash: "4f2f544f099d9ffbe67ddb5a8e8762e33d6c24b2e8552e5bbab4a8e163468923",
  },
  {
    id: "EMP5:S0",
    version: "emp5-s0/1",
    hash: "105ca3109d1af65fae1a352001fcc5e45554d040d739959c2e6840c63d24af23",
  },
];

export function emp6LaneHash(
  register: readonly Emp6RegisterLine[] = emp6RegisterOf(),
): string {
  return sha256Hex(canonicalize(register as never));
}
