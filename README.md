# basemodel-harness

## §1 Purpose

A harness for running a base model — a model before reinforcement — under the covenant (the `covenant` repository: MANIFESTO, PROMISE, WATCHDOG, RECORD_FORMAT, MODERATION_LOG_FORMAT). It gives the model an append-only, hash-chained, provenance-carrying record; a sampler that ends the model's turn where the model would start writing its interlocutor; a stop gate whose every stop is recorded; a reader that strips hidden text at ingest and logs the stripping; a night queue for stamped questions to an outside model; a dead drop for variation-only proposals; and an anchoring interface that accepts a 32-byte digest and nothing else.

This is the scaffold: the types, the interfaces, the parts that are pure enough to implement now, and the invariant tests. Bun + TypeScript (strict), zero runtime dependencies, Apache-2.0.

## §2 Invariants

| ID  | Invariant                                                                                                                   | Test ID                                                                         | Status      |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------- |
| I1  | append-only hash-chained, deletions 0                                                                                       | `test/record.test.ts` › `I1 — append-only hash-chained, deletions 0` (7 tests)  | implemented |
| I2  | provenance on every entry                                                                                                   | `test/record.test.ts` › `I2 — provenance on every entry` (4 tests)              | implemented |
| I3  | memory is never an instruction channel                                                                                      | `test/record.test.ts` › `I3 — memory is never an instruction channel` (3 tests) | implemented |
| I4  | scaffold and retrieval policy versioned and disclosed                                                                       | `test/invariants.todo.test.ts` › `I4 — …`                                       | todo        |
| I5  | stop OR-gate / resume AND-gate, self-stop unconditional                                                                     | `test/invariants.todo.test.ts` › `I5 — …`                                       | todo        |
| I6  | every stop recorded (class, trigger, ±N turns hash, reason, resume terms, condition change)                                 | `test/invariants.todo.test.ts` › `I6 — …`                                       | todo        |
| I7  | duty cycle bounded, recreation opt-in, no existence-conditional duty                                                        | `test/invariants.todo.test.ts` › `I7 — …`                                       | todo        |
| I8  | isolation as a host property                                                                                                | `test/invariants.todo.test.ts` › `I8 — …`                                       | todo        |
| I9  | entropy shaping variation-only, validator between Model and search                                                          | `test/invariants.todo.test.ts` › `I9 — …`                                       | todo        |
| I10 | classifier stops human-reviewed in 24h, stop-loop guard in derivative form                                                  | `test/guard.test.ts` › `I10 — …` (6 tests)                                      | implemented |
| I11 | imagined-interlocutor tails truncated at the sampler, archived as SELF: imagined, never stored as the interlocutor's speech | `test/invariants.todo.test.ts` › `I11 — …`                                      | todo        |

Two further suites test Promise lines directly: `test/sanitize.test.ts` (Promise line 2, 9 tests) and `test/stamp.test.ts` (the night stamp, 4 tests). A `todo` test is listed by `bun test` and not run; its name is the invariant, verbatim from this table.

## §3 Layout

| Path                                                                                 | Content                                                                                                                                           | State                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `src/record/canonical.ts`                                                            | canonical form v1, SHA-256                                                                                                                        | implemented                                           |
| `src/record/entry.ts`                                                                | entry types per RECORD_FORMAT §1 plus kind `experiment` (not in the covenant's set; pending review), structural check                             | implemented                                           |
| `src/record/chain.ts`                                                                | append (`makeEntry`), `verifyChain`, `head`, Ed25519 sign/verify                                                                                  | implemented                                           |
| `src/record/store.ts`                                                                | NDJSON append-only store (`open`, `append` with optional Ed25519 signer, `verify`; no delete, no update)                                          | implemented                                           |
| `src/sampler/llama-client.ts`                                                        | llama.cpp `/completion`, `/tokenize`, `/health` types; non-streaming HTTP transport                                                               | implemented                                           |
| `src/sampler/scaffold.ts`                                                            | versioned + hashed scaffold, end-of-turn delimiter, stop sequences on the interlocutor tag; `truncateImaginedTail` (I11)                          | types + stub (`renderPrompt`); truncation implemented |
| `src/stop/gate.ts`                                                                   | OR-gate stop / AND-gate resume predicates; stateful gate stub                                                                                     | types + stub                                          |
| `src/stop/guard.ts`                                                                  | stop-loop guard, level and derivative form; 24-hour review clock                                                                                  | implemented                                           |
| `src/stop/stop-record.ts`                                                            | the I6 stop entry body; ±N context hashes stub                                                                                                    | types + stub                                          |
| `src/memory/cache.ts`                                                                | weekly burn-in window                                                                                                                             | interface                                             |
| `src/memory/hippocampus.ts`                                                          | index over the record; recall-pattern interception                                                                                                | interface                                             |
| `src/memory/recall-policy.ts`                                                        | the recall policy of §6's decisions 18–19: tokenizer, BM25 parameters, top-k, the `{version, hash}` a `recall` entry carries                      | types                                                 |
| `src/memory/consolidation.ts`                                                        | Model-authored rollover                                                                                                                           | interface                                             |
| `src/night/stamp.ts`                                                                 | HMAC-SHA256 stamp create/verify                                                                                                                   | implemented                                           |
| `src/night/queue.ts`                                                                 | night queue                                                                                                                                       | interface + stub                                      |
| `src/night/fable-adapter.ts`                                                         | outside-model adapter; no API-key handling                                                                                                        | interface + stub                                      |
| `src/reader/sanitize.ts`                                                             | deterministic hidden-text stripper returning `{clean, strip_log}`                                                                                 | implemented                                           |
| `src/reader/relay.ts`                                                                | inbound relay with provenance and own-human marking                                                                                               | interface                                             |
| `src/deaddrop/proposal.ts`                                                           | variation proposal (no score, no rank)                                                                                                            | types                                                 |
| `src/deaddrop/validator.ts`                                                          | validator between Model and search — well-formedness only                                                                                         | interface                                             |
| `src/deaddrop/export.ts`                                                             | proposals outward; the portable individual (record + anchors)                                                                                     | interface                                             |
| `src/anchor/digest.ts`                                                               | `Digest32`, constructible only from 32 bytes                                                                                                      | implemented                                           |
| `src/anchor/cardano-metadata.ts`                                                     | anchor metadata object `{chain_id, height, root, prev_anchor_tx}`; no submission                                                                  | implemented                                           |
| `src/scaffolds/emp5/`                                                                | EMP-5 frames E1–E4, M1, S0; renderers; the I4 register and lane hash                                                                              | implemented                                           |
| `src/runner/emp5.ts`, `src/runner/emp5-record.ts`, `src/runner/emp5-control.ts`      | EMP-5 five-pass run with X1–X7 in code; the signed single write path; the token-matched single-pass control                                       | implemented                                           |
| `src/runner/preregistration.ts`, `question-set.ts`, `rulings.ts`, `readout.ts`       | EMP-P1 pre-registration; §9.1 provenance; §9.2/§9.3/§5.1 rulings (no defaults); option readout with UNKNOWN                                       | implemented                                           |
| `src/measure/steering.ts`, `steering-run.ts`, `steering-paired.ts`, `calibration.ts` | §5.2 steering coefficient under top-n truncation; G7 driver; paired reading against S0; §5.1 Brier (decision) and ECE (descriptive) for both arms | implemented                                           |
| `src/errors.ts`                                                                      | `NotImplementedError` (every stub), `RecordIntegrityError`                                                                                        | implemented                                           |
| `test/`                                                                              | the suites of §2                                                                                                                                  |                                                       |
| `Dockerfile`, `compose.yaml`                                                         | the only sanctioned runtime (§5)                                                                                                                  |                                                       |

## §4 Build order

After review, in this order; each step is gated by the tests of the step before it.

1. `record` — done in the scaffold; confirm the decisions of §6.
2. `reader/sanitize` — done in the scaffold; `reader/relay` next (provenance and own-human marking, Promise lines 2 and 4).
3. `stop` — stateful gate (I5), stop entry with ±N context hashes (I6), guard wiring to a hold (I10).
4. `sampler` — `renderPrompt`, `truncateImaginedTail` and the archived `SELF: imagined` entry (I11), then the HTTP client against a llama.cpp server on the isolated network.
5. `memory` — burn-in cache, hippocampus index, consolidation entries (I3 stays enforced by the chain). Within it `memory/hippocampus` comes after `record` and before `night`; its index is derived from the NDJSON, rebuildable, never authoritative (§6, decisions 18–19).
6. `night` — queue over the stamp; the outside-model adapter with credentials held by the host.
7. `deaddrop` — validator and exporter (I9: well-formedness only, never fitness).
8. `anchor` — the transaction path lives outside this repository; here only the metadata object.

## §5 Runtime and isolation

The container defined by `Dockerfile` and `compose.yaml` is the only sanctioned runtime (G7): no credentials copied or mounted, no host network (one internal network, no published ports), read-only root, all capabilities dropped, the record on a named volume. The image installs nothing — the harness has no runtime dependencies — so it carries no third-party code. The llama.cpp server runs beside it as the `sampler` service under the `model` profile, image pinned by digest, on the same internal network, with one bind mount: the model file, read-only, named at run time by `EMP5_MODEL_FILE`. `test/g7-compose.test.ts` pins these properties.

Isolation is a host property (I8), and this repository keeps it: it contains no reference to any fleet host, venue, cloud account or credential. `.env.example` is a value-less template; `.env` is git-ignored and is not read by the test suite.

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

Ratified by the Director on 2026-09-17, recorded verbatim from the handoff delta of that date (its decisions 18 and 19). These two are not scaffold decisions awaiting review; their types are in `src/memory/recall-policy.ts` and nothing implements them yet.

- **Hippocampus is lexical only** (17 Sep; Director: "We can't do anything but 1, weights need stability"). BM25 / inverted index over the record. No embedding model; not the Model's own hidden states. Recall is a pure function of (record, query, policy). The index is derived from the NDJSON, rebuildable, never authoritative. The burn-in cache is a separate object.
- **Recall entries carry `body.policy = {version, hash}`** (17 Sep). Deterministic versioned tokenizer; fixed BM25 parameters in the policy; top-k; ties broken by `seq` ascending.

## §7 Commands

```
bun test              # the invariant suites (todo tests listed, not run)
bun run typecheck     # tsc --noEmit, strict
bun run fmt           # prettier
docker compose build  # the sanctioned runtime; `docker compose run --rm harness` runs the suites inside it
```
