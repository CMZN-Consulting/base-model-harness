/**
 * The typist's act on a held `say:` line (bridge spec §4): release it to the common room, or
 * decline it with a reason. Posting itself happens in `sitting-listen.ts`, under `room-a` — this script
 * only changes the outbox's state and records who did it and when.
 *
 *   bun run sitting-say -- --release ID --typist NAME
 *   bun run sitting-say -- --decline ID --why TEXT --typist NAME
 */
import type { KeyObject } from "node:crypto";
import { RecordStore } from "../record/store.ts";
import { EMP6 } from "./emp6-record.ts";
import {
  appendOutboxRow,
  isDegenerateSayText,
  outboxState,
  readOutboxRows,
} from "./sitting-outbox.ts";
import {
  loadKey,
  OUTBOX_PATH,
  RECORD,
  typistFromArgs,
} from "./sitting-session.ts";

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

export type RoomASayDeps = {
  readonly outboxPath: string;
  readonly recordPath: string;
  readonly signer: KeyObject;
  readonly now: () => Date;
};

/** Real files by default (the CLI); a test passes its own tmpdir paths and a throwaway key. */
async function resolvedDeps(
  deps?: Partial<RoomASayDeps>,
): Promise<RoomASayDeps> {
  return {
    outboxPath: deps?.outboxPath ?? OUTBOX_PATH,
    recordPath: deps?.recordPath ?? RECORD,
    signer: deps?.signer ?? (await loadKey()),
    now: deps?.now ?? (() => new Date()),
  };
}

export async function runSittingSay(
  argv: readonly string[],
  depsIn?: Partial<RoomASayDeps>,
): Promise<string> {
  const typist = typistFromArgs(argv).trim().toLowerCase();
  const releaseId = flagValue(argv, "--release");
  const declineId = flagValue(argv, "--decline");
  if ((releaseId === undefined) === (declineId === undefined)) {
    throw new Error("say exactly one of --release ID or --decline ID");
  }
  const id = (releaseId ?? declineId) as string;
  const deps = await resolvedDeps(depsIn);
  const rows = await readOutboxRows(deps.outboxPath);
  const row = outboxState(rows).get(id);
  if (row === undefined) throw new Error(`no held line named ${id}`);
  if (row.status !== "held")
    throw new Error(`${id} is ${row.status}, not held`);
  const at = deps.now().toISOString();

  const store = await RecordStore.open(deps.recordPath);
  const signer = deps.signer;

  if (releaseId !== undefined) {
    if (isDegenerateSayText(row.words)) {
      await appendOutboxRow(deps.outboxPath, {
        ...row,
        status: "refused",
        at,
        by: typist,
        why: "the waste check",
      });
      return `refused: ${id} fails the waste check (a repeated block, or a column of signs)`;
    }
    await appendOutboxRow(deps.outboxPath, {
      ...row,
      status: "release_requested",
      at,
      by: typist,
    });
    await store.append(
      {
        provenance: "DERIVED",
        derived_from: [row.entry_hash],
        author: typist,
        kind: "experiment",
        body: {
          experiment: EMP6,
          type: "COMMON_ROOM_SAY_RELEASED",
          run_id: row.run_id,
          id,
          who: typist,
          when: at,
        },
      },
      signer,
    );
    return `${id} released; the listener posts it under room-a next`;
  }

  const why = flagValue(argv, "--why");
  if (why === undefined || why.trim().length === 0) {
    throw new Error("--decline needs --why TEXT");
  }
  await appendOutboxRow(deps.outboxPath, {
    ...row,
    status: "declined",
    at,
    by: typist,
    why: why.trim(),
  });
  await store.append(
    {
      provenance: "DERIVED",
      derived_from: [row.entry_hash],
      author: typist,
      kind: "experiment",
      body: {
        experiment: EMP6,
        type: "COMMON_ROOM_SAY_DECLINED",
        run_id: row.run_id,
        id,
        who: typist,
        when: at,
        why: why.trim(),
      },
    },
    signer,
  );
  return `${id} declined`;
}

if (import.meta.main) {
  try {
    process.stdout.write(`${await runSittingSay(process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(
      `${String(error instanceof Error ? error.message : error)}\n`,
    );
    process.exitCode = 1;
  }
}
