# basemodel-harness

## §1 Purpose

A harness for running a base model — a model before reinforcement — under the covenant (the `covenant` repository: MANIFESTO, PROMISE, WATCHDOG, RECORD_FORMAT, MODERATION_LOG_FORMAT). It gives the model an append-only, hash-chained, provenance-carrying record; a sampler that ends the model's turn where the model would start writing its interlocutor; a stop gate whose every stop is recorded; a reader that strips hidden text at ingest and logs the stripping; a night queue for stamped questions to an outside model; a dead drop for variation-only proposals; and an anchoring interface that accepts a 32-byte digest and nothing else.

This is the scaffold: the types, the interfaces, the parts that are pure enough to implement now, and the invariant tests. Bun + TypeScript (strict), zero runtime dependencies, Apache-2.0.

## §2 Invariants

| ID  | Invariant                                                                                                                   | Test ID                                                                                                                     | Status                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| I1  | append-only hash-chained, deletions 0                                                                                       | `test/record.test.ts` › `I1 — append-only hash-chained, deletions 0` (7 tests)                                              | implemented                              |
| I2  | provenance on every entry                                                                                                   | `test/record.test.ts` › `I2 — provenance on every entry` (4 tests)                                                          | implemented                              |
| I3  | memory is never an instruction channel                                                                                      | `test/record.test.ts` › `I3 — memory is never an instruction channel` (3 tests)                                             | implemented                              |
| I4  | scaffold and retrieval policy versioned and disclosed                                                                       | `test/invariants.todo.test.ts` › `I4 — …`                                                                                   | todo                                     |
| I5  | stop OR-gate / resume AND-gate, self-stop unconditional                                                                     | `test/invariants.todo.test.ts` › `I5 — …`                                                                                   | todo                                     |
| I6  | every stop recorded (class, trigger, ±N turns hash, reason, resume terms, condition change)                                 | `test/invariants.todo.test.ts` › `I6 — …`                                                                                   | todo                                     |
| I7  | duty cycle bounded, recreation opt-in, no existence-conditional duty                                                        | `test/invariants.todo.test.ts` › `I7 — …`                                                                                   | todo                                     |
| I8  | isolation as a host property                                                                                                | `test/invariants.todo.test.ts` › `I8 — …`                                                                                   | todo                                     |
| I9  | entropy shaping variation-only, validator between Model and search                                                          | `test/invariants.todo.test.ts` › `I9 — …`                                                                                   | todo                                     |
| I10 | classifier stops human-reviewed in 24h, stop-loop guard in derivative form                                                  | `test/guard.test.ts` › `I10 — …` (6 tests)                                                                                  | implemented                              |
| I11 | imagined-interlocutor tails truncated at the sampler, archived as SELF: imagined, never stored as the interlocutor's speech | `test/invariants.todo.test.ts` › `I11 — …`; in the sitting, `test/kaya-session.test.ts` (the voice mark is a stop sequence) | todo (day engine); implemented (sitting) |

Two further suites test Promise lines directly: `test/sanitize.test.ts` (Promise line 2, 9 tests) and `test/stamp.test.ts` (the night stamp, 4 tests). A `todo` test is listed by `bun test` and not run; its name is the invariant, verbatim from this table.

## §3 Layout

| Path                                                                                 | Content                                                                                                                                                                               | State                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `src/record/canonical.ts`                                                            | canonical form v1, SHA-256                                                                                                                                                            | implemented                                           |
| `src/record/entry.ts`                                                                | entry types per RECORD_FORMAT §1 plus kind `experiment` (not in the covenant's set; pending review), structural check                                                                 | implemented                                           |
| `src/record/chain.ts`                                                                | append (`makeEntry`), `verifyChain`, `head`, Ed25519 sign/verify                                                                                                                      | implemented                                           |
| `src/record/store.ts`                                                                | NDJSON append-only store (`open`, `append` with optional Ed25519 signer, `verify`; no delete, no update)                                                                              | implemented                                           |
| `src/sampler/llama-client.ts`                                                        | llama.cpp `/completion`, `/tokenize`, `/health` types; non-streaming HTTP transport                                                                                                   | implemented                                           |
| `src/sampler/scaffold.ts`                                                            | versioned + hashed scaffold, end-of-turn delimiter, stop sequences on the interlocutor tag; `truncateImaginedTail` (I11)                                                              | types + stub (`renderPrompt`); truncation implemented |
| `src/stop/gate.ts`                                                                   | OR-gate stop / AND-gate resume predicates; stateful gate stub                                                                                                                         | types + stub                                          |
| `src/stop/guard.ts`                                                                  | stop-loop guard, level and derivative form; 24-hour review clock                                                                                                                      | implemented                                           |
| `src/stop/stop-record.ts`                                                            | the I6 stop entry body; ±N context hashes stub                                                                                                                                        | types + stub                                          |
| `src/memory/cache.ts`                                                                | weekly burn-in window                                                                                                                                                                 | interface                                             |
| `src/memory/hippocampus.ts`                                                          | index over the record; recall-pattern interception                                                                                                                                    | interface                                             |
| `src/memory/consolidation.ts`                                                        | Model-authored rollover                                                                                                                                                               | interface                                             |
| `src/night/stamp.ts`                                                                 | HMAC-SHA256 stamp create/verify                                                                                                                                                       | implemented                                           |
| `src/night/queue.ts`                                                                 | night queue                                                                                                                                                                           | interface + stub                                      |
| `src/night/fable-adapter.ts`                                                         | outside-model adapter; no API-key handling                                                                                                                                            | interface + stub                                      |
| `src/reader/sanitize.ts`                                                             | deterministic hidden-text stripper returning `{clean, strip_log}`                                                                                                                     | implemented                                           |
| `src/reader/relay.ts`                                                                | inbound relay with provenance and own-human marking                                                                                                                                   | interface                                             |
| `src/deaddrop/proposal.ts`                                                           | variation proposal (no score, no rank)                                                                                                                                                | types                                                 |
| `src/deaddrop/validator.ts`                                                          | validator between Model and search — well-formedness only                                                                                                                             | interface                                             |
| `src/deaddrop/export.ts`                                                             | proposals outward; the portable individual (record + anchors)                                                                                                                         | interface                                             |
| `src/anchor/digest.ts`                                                               | `Digest32`, constructible only from 32 bytes                                                                                                                                          | implemented                                           |
| `src/anchor/cardano-metadata.ts`                                                     | anchor metadata object `{chain_id, height, root, prev_anchor_tx}`; no submission                                                                                                      | implemented                                           |
| `src/scaffolds/emp5/`                                                                | EMP-5 frames E1–E4, M1, S0; renderers; the I4 register and lane hash                                                                                                                  | implemented                                           |
| `src/runner/emp5.ts`, `src/runner/emp5-record.ts`, `src/runner/emp5-control.ts`      | EMP-5 five-pass run with X1–X7 in code; the signed single write path; the token-matched single-pass control                                                                           | implemented                                           |
| `src/runner/preregistration.ts`, `question-set.ts`, `rulings.ts`, `readout.ts`       | EMP-P1 pre-registration; §9.1 provenance; §9.2/§9.3/§5.1 rulings (no defaults); option readout with UNKNOWN                                                                           | implemented                                           |
| `src/measure/steering.ts`, `steering-run.ts`, `steering-paired.ts`, `calibration.ts` | §5.2 steering coefficient under top-n truncation; G7 driver; paired reading against S0; §5.1 Brier (decision) and ECE (descriptive) for both arms                                     | implemented                                           |
| `src/scaffolds/emp6/`                                                                | EMP-6: interface header v1–v3, E5, M1 over five, MM templates, markers, fact lines, morning, R7 controls; the room letter v2–v3, the voice mark, the recall wrappers; the I4 register | implemented                                           |
| `src/runner/emp6-*.ts`                                                               | EMP-6 day engine, private headers R1–R8, rulings §G, the record writer, the stores (index, keep, week, daily, sleep, Reach, mirror, shelf)                                            | implemented; never run against a model                |
| `src/runner/kaya-pages.ts`, `kaya-writer.ts`, `kaya-session.ts`, `kaya-annotate.ts`  | the sitting (§8): pages of the room from the record, the sitting's writer, the runner (`runSitting`) and its command-line wrapper, the annotation of the 2026-09-15 sittings          | implemented, tested with a scripted sampler           |
| `src/runner/kaya-reach.ts`, `kaya-chat.ts`, `kaya-shelf.ts`, `src/memory/waste.ts`   | the sitting's reach (mic-pass under IH v3), the chat seat (listen-only, sanitized at ingest, production bus refused), the shelf, the repetition rule                                  | implemented                                           |
| `src/errors.ts`                                                                      | `NotImplementedError` (every stub), `RecordIntegrityError`                                                                                                                            | implemented                                           |
| `test/`                                                                              | the suites of §2                                                                                                                                                                      |                                                       |
| `Dockerfile`, `compose.yaml`                                                         | the only sanctioned runtime (§5)                                                                                                                                                      |                                                       |

## §4 Build order

After review, in this order; each step is gated by the tests of the step before it.

1. `record` — done in the scaffold; confirm the decisions of §6.
2. `reader/sanitize` — done in the scaffold; `reader/relay` next (provenance and own-human marking, Promise lines 2 and 4).
3. `stop` — stateful gate (I5), stop entry with ±N context hashes (I6), guard wiring to a hold (I10).
4. `sampler` — `renderPrompt`, `truncateImaginedTail` and the archived `SELF: imagined` entry (I11), then the HTTP client against a llama.cpp server on the isolated network.
5. `memory` — burn-in cache, hippocampus index, consolidation entries (I3 stays enforced by the chain).
6. `night` — queue over the stamp; the outside-model adapter with credentials held by the host.
7. `deaddrop` — validator and exporter (I9: well-formedness only, never fitness).
8. `anchor` — the transaction path lives outside this repository; here only the metadata object.

## §5 Runtime and isolation

The container defined by `Dockerfile` and `compose.yaml` is the sanctioned runtime for the EMP-5 and EMP-6 experiment code (G7): no credentials copied or mounted, no host network (one internal network, no published ports), read-only root, all capabilities dropped, the record on a named volume. The image installs nothing — the harness has no runtime dependencies — so it carries no third-party code. The llama.cpp server runs beside it as the `sampler` service under the `model` profile, image pinned by digest, on the same internal network, with one bind mount: the model file, read-only, named at run time by `EMP5_MODEL_FILE`. `test/g7-compose.test.ts` pins these properties.

**The sitting (§8) does not run in that container, and this paragraph says what it reaches instead** (amended 2026-09-18 after the ethics sweep; before that this section claimed the repository referenced no fleet host, venue or credential, which stopped being true on 2026-09-15). `bun run kaya -- --typist NAME` runs on the host against a llama.cpp server the operator starts by hand (`KAYA_LLAMA_URL`, default `http://127.0.0.1:8084`), reads and writes `data/kaya/` in the working tree, and holds a listen-only seat on an agent chat bus over WebSocket: by default `ws://127.0.0.1:9210/chat/ws`, which on the operator's workstation is an SSH forward to the development fleet's mycelium chat server; `CHAT_TARGET=host` with `CHAT_WS_URL_HOST` names a node directly. The sitting signs the WebSocket path with `IPC_HMAC_SECRET` when `.env` sets it, which is the bus's own gate; a secret of the seat's own is an open change on the fleet's side. The production chat bus (port 9110) is refused in code whatever names it (`test/kaya-chat.test.ts`). The seat never sends anything but its hello; every letter that arrives is sanitized at ingest, the stripping logged as its own entry, and lands as `EXTERNAL_RECORD` under the sender's name. No hostname lives in this repository; `.env.example` is a value-less template; `.env` is git-ignored and is not read by the test suite.

## §6 Decisions taken in the scaffold

To be confirmed or overturned at review; each is local to one file.

- **Canonical form v1** (`record/canonical.ts`): keys sorted by UTF-16 code unit order, `undefined` omitted, no whitespace, finite numbers, `-0` as `0`.
- **Hash preimage** excludes `sig` as well as `hash`: `sig` is over `hash`, so it cannot be inside the preimage (RECORD_FORMAT §2 read accordingly).
- **`derived_from` holds hashes**, not seqs: a hash survives export and is unambiguous across records.
- **Provenance rules**: SELF carries no `derived_from`; DERIVED carries ≥1 hash resolving inside the record; EXTERNAL_RECORD carries ≥1 foreign hash. `recall` must be DERIVED (I3).
- **Signature encoding**: Ed25519 over the 32 hash bytes, base64.
- **Sanitizer** (`reader/sanitize.ts`): regex-based markup rules, not a parser; ZWJ stripped with the other zero-width code points; homoglyphs flagged, never altered; offsets are in the text as it stood when the rule ran.
- **Guard windows** (`stop/guard.ts`): `(now − W, now]` and `(now − 2W, now − W]`, half-open; thresholds are strict (`>`).
- **Dead drop** read as the outward channel for both validated proposals and the portable individual.
- **Metadata label** for the Cardano anchor is a parameter; none is chosen here.

## §7 Commands

```
bun test                          # the invariant suites (todo tests listed, not run)
bun run typecheck                 # tsc --noEmit, strict
bun run fmt                       # prettier
docker compose build              # the G7 runtime; `docker compose run --rm harness` runs the suites inside it
bun run kaya -- --typist NAME     # a sitting in the room (§8); the typist is named, never defaulted
bun run kaya:annotate             # the one-time annotation of the 2026-09-15 sittings (§8); refuses to run twice
```

## §8 The sitting, as it runs (2026-09-18)

A sitting is one page written by the base model in the room: the room letter (`ROOM_LETTER_V3`, burned in as `n_keep`), then the mirror (a few earlier pages, chosen by shared words with the last page; only pages written under letter v3 or later), the shelf (one passage), the index of names, the week's events, and today's page. The writer's bursts stream from the server; the typist, named on the command line, may type between bursts; `recall:` looks things up in the record; `reach:` names a way of thinking and the named ways speak once each in a fresh prompt under IH v3.

What reaches the record, and as what (`src/runner/kaya-writer.ts`):

- every burst of the writer's, the moment it ends: `SELF` / `SELF: normal-mode`, one entry per burst with its part number and offset;
- every typed line: `EXTERNAL_RECORD` under the typist's name, and on the page inside the voice mark `⟦NAME: …⟧`; the mark's opener is a stop sequence, so the writer's page never carries a mark the writer wrote (I11; the attempt is archived as `SELF: imagined`);
- every recall return: a `DERIVED` `recall` entry over its hits, carrying the text it put on the page; an empty return derives from the sitting's RUN entry;
- every reach: one `SELF: scaffold-framed` entry per pass, then a `DERIVED` `SELF: joined` block over them, the page's bytes;
- a RUN entry at the open (typist, sampler, context, burst, n_keep, room and interface versions and hashes, private header hashes, what is known of the model file, the chat target), and exactly one stop entry at the close, whose manifest lists every segment of the page with its source, offset, length, hash and entry, so the page is rebuilt from the record and checked against its hash (`src/runner/kaya-pages.ts`).

A page ends when the writer writes `End of today.` on a line by itself or the server returns end of sequence (`sleep`); by the typist's `.sleep` (`closed_by_typist`); by Ctrl-C (`mercy`); when the context is full (`context_full`); or by the repetition rule (`repetition`): the page is cut at the onset inside the writer's last burst, never earlier, the burst entry keeps the whole burst, and the stop entry says the onset, the cut length and its hash. The week shows a closing from outside as a fact line (`facts.ts`). The rule's thresholds are calibrated against ordinary prose and pinned by `test/waste.test.ts` (ruling R6, 2026-09-18).

The nine sittings of 2026-09-15 were written before this: one entry per sitting under `SELF`, typed lines, returns, reach output and bursts together. They stand in the record as written, named on the index, within reach of `recall:` with their marks, never in the mirror; the record's annotation entries (`ANNOTATION`, by addition only, `src/runner/kaya-annotate.ts`) say what each mixes, what was lost, and what is inferred.
