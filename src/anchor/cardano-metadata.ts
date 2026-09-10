/**
 * Anchor metadata for a Cardano transaction (RECORD_FORMAT §4): `{chain_id, height, root,
 * prev_anchor_tx}` under one metadata label. Builds the object only — no wallet, no signing, no
 * submission; those are the host's, after review.
 *
 * Cardano metadata constraints honoured here: the label is an unsigned integer; strings are at
 * most 64 bytes of UTF-8; integers are integers. A 32-byte digest is written as 64 hex characters,
 * which fits the string limit exactly.
 */
import { digest32ToHex, type Digest32 } from "./digest.ts";

export type AnchorRecord = {
  readonly chain_id: string;
  /** Height of the record (number of entries) at the anchor. */
  readonly height: number;
  /** Hex of the anchored digest. */
  readonly root: string;
  /** Transaction hash of the previous anchor, hex; absent for the first anchor. */
  readonly prev_anchor_tx?: string;
};

export type AnchorMetadataBody = {
  readonly chain_id: string;
  readonly height: number;
  readonly root: string;
  readonly prev_anchor_tx?: string;
};

export type CardanoMetadata = { readonly [label: string]: AnchorMetadataBody };

const MAX_STRING_BYTES = 64;
const TX_HASH = /^[0-9a-f]{64}$/;

function assertMetadataString(name: string, value: string): void {
  if (Buffer.byteLength(value, "utf8") > MAX_STRING_BYTES) {
    throw new RangeError(`${name} exceeds ${MAX_STRING_BYTES} bytes of UTF-8`);
  }
}

/** The anchoring interface: a label, a chain id, a height, a 32-byte digest, and the previous anchor's tx hash. */
export function buildAnchorMetadata(
  label: number,
  chainId: string,
  height: number,
  root: Digest32,
  prevAnchorTx?: string,
): CardanoMetadata {
  if (!Number.isInteger(label) || label < 0)
    throw new RangeError("label must be an unsigned integer");
  if (!Number.isInteger(height) || height < 0)
    throw new RangeError("height must be an unsigned integer");
  assertMetadataString("chain_id", chainId);
  if (prevAnchorTx !== undefined && !TX_HASH.test(prevAnchorTx)) {
    throw new RangeError("prev_anchor_tx must be 64 lowercase hex characters");
  }
  const body: AnchorMetadataBody = {
    chain_id: chainId,
    height,
    root: digest32ToHex(root),
    ...(prevAnchorTx !== undefined ? { prev_anchor_tx: prevAnchorTx } : {}),
  };
  return { [String(label)]: body };
}

/** The anchor as it is kept beside the record (RECORD_FORMAT §5) once the transaction exists. */
export function anchorRecord(body: AnchorMetadataBody): AnchorRecord {
  return body;
}
