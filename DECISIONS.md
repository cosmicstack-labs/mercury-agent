## ADR-022: Operating a fleet — cost, runs, kill switch

- **Context**: ADR-020 and ADR-021 made bot behaviour bounded and legible in the journal, but the owner still had no view of where tokens went, no way to see what a run did without opening JSON files, no single stop, and a dead-letter queue full of pre-ADR-020 misclassified failures with no way to clear it. Onboarding presented the budget as optional.
- **Decision**: Surfaces on top of the ADR-020/021 data, no new runtime behaviour: `BotJournal.usage(since)` aggregates runs, outcomes and tokens over rotations; `BotManager.costReport(days)` rolls bots up into fleets with today's spend against the effective cap; `listTranscripts` / `readTranscript` expose the per-run transcripts; `stopAll` / `startAll` cascade `stop` / `start` over every lead and solo; `clearDlq(botId?)` is implemented in both queue backends. The TUI gets `/bots cost`, `/bots show`, `/bots stop all` / `start all`, `/bots dlq clear`; the web API gets matching routes. Onboarding's budget step offers sizes (light / standard / heavy / number / none) with standard as the default that applies when the owner just types their first task, and names the deliverables folder.
- **Consequence**: An owner can answer "what did this cost, what did it make, what did that run do, stop everything" from the chat. Pricing in currency is deliberately not shown: per-provider rates change and would be wrong more often than useful; tokens against caps is the stable unit.

## ADR-023: Bots from the phone — tappable controls, files not paths

- **Context**: The bots surface was complete in the TUI and stale everywhere else: the TUI's slash completion listed 15 of ~35 `/bots` subcommands, the website table fewer, Telegram's command menu had no `bots` entry at all, and controlling a fleet from Telegram meant typing ids from memory. Results asked for from Telegram came back as `📁 Delivered → /Users/…` — a path on the owner's Mac, unreadable on a phone. The owner runs the fleet from the phone more than from the terminal.
- **Decision**: One generic mechanism, no bot-specific Telegram code: `TelegramChannel.sendWithActions(text, rows)` renders buttons whose callback data is a short token (`ba:<token>`, 64-byte cap) mapped to a slash command in a bounded map; a tap by an approved user is emitted as an ordinary `ChannelMessage` whose content is that command. Nothing downstream knows about taps — `/bots stop ceo` from a button is routed, permission-checked and answered exactly as the typed one. `/bots` renders Stop/Start, Run, Runs per lead/solo and Cost, Outputs, Doctor, Stop all for the fleet when the channel has `sendWithActions`; `/bots outputs` renders one 📎 per file. `BotManager.setSendFile` pushes each deliverable to the requesting remote chat after the text; `/bots fetch` sends one on demand. `/bots doctor` (`BotManager.doctor()` over `runBotDoctor`) and `/bots help` exist as actions. The slash list, busy-mode `/help`, the Telegram command menu and the docs table list every subcommand. The liveness PR's doc edits (CHANGELOG, BOTS-ARCHITECTURE, website) had been corrupted into `undefined` strings by a bad replace; restored from the previous commit and rewritten here.
- **Consequence**: The fleet is operable from a phone without typing ids: see, stop, start, run, inspect, fetch. The token map is per-process, so buttons on an old message after a restart answer "Expired — send /bots again" rather than running a stale command. Discord/Slack can adopt the same `sendWithActions` contract; until they do, `/bots` falls back to text there.

# Mercury — Decisions

> Architecture Decision Records. New ones appended as we go.

## ADR-001: TypeScript + Node.js

- **Context**: Need a runtime for 24/7 headless agent with future GUI, mobile, and chat integrations.
- **Decision**: TypeScript on Node.js.
- **Consequence**: Best AI SDK ecosystem (Vercel AI SDK), Ink for TUI, grammY for Telegram, easiest path to every future channel.

## ADR-002: Ink for TUI

- **Context**: CLI needs to feel alive — animations, progress, typewriter effects.
- **Decision**: Ink + React for terminal UI.
- **Consequence**: Steeper learning curve than Commander, but legendary UX. Initial CLI uses readline; Ink added in Phase 2.

## ADR-003: Flat-file memory

- **Context**: Memory needs to be simple, inspectable, git-friendly.
- **Decision**: JSONL for long-term/episodic, JSON for short-term.
- **Consequence**: Easy to debug, no DB dependency. May need SQLite later for semantic search.

## ADR-004: grammY for Telegram

- **Context**: Need Telegram integration with streaming and typing.
- **Decision**: grammY + @grammyjs/stream + @grammyjs/auto-retry.
- **Consequence**: Best TypeScript Telegram framework. Built-in streaming support. Active community.

## ADR-005: Vercel AI SDK for LLM

- **Context**: Multiple providers (OpenAI, Anthropic, DeepSeek) with streaming.
- **Decision**: Vercel AI SDK (`ai` package) with provider-specific adapters.
- **Consequence**: Unified API, built-in streaming, tool calling. Provider swaps are one-line changes.

## ADR-006: Soul as separate markdown files

- **Context**: Agent personality needs to be editable, versionable, and token-efficient.
- **Decision**: Four separate markdown files: soul.md, persona.md, taste.md, heartbeat.md. Only soul + persona injected every request; taste + heartbeat selectively.
- **Consequence**: ~350 token baseline for identity. Owner can edit personality without code changes.
- **Amendment (2026-12-16)**: Until now only soul.md and persona.md reached the model; taste.md and heartbeat.md were written but never read. Now:
  - taste.md is part of the identity, after the persona. The identity is the cached prefix of every request (ADR-039), so selective injection would save almost nothing.
  - heartbeat.md guides the new-chat suggestions, the one place Mercury decides on its own what to bring up. The heartbeat's maintenance (pruning, reflection, budget and schedule notices) stays in code.
  - Edits apply on the next turn: the identity re-reads a file when its size or modification time changes, instead of caching it until restart.
  - With the default files the identity is about 3,150 characters (~790 tokens), not ~350.

## ADR-007: Agent Skills specification

- **Context**: Skills need to be modular, installable at runtime, and token-efficient.
- **Decision**: Adopt the Agent Skills spec (agentskills.io). Skills use `SKILL.md` with YAML frontmatter + markdown instructions. Stored in `~/.mercury/skills/`. Progressive disclosure: only name+description loaded at startup; full instructions loaded on invocation.
- **Consequence**: Skills are human-readable markdown, no code required. Token budget stays low. Install by pasting content or URL.

## ADR-008: Scheduler with YAML persistence

- **Context**: Mercury needs to set reminders, run periodic tasks, and trigger skills on a schedule.
- **Decision**: Expose `schedule_task`, `list_scheduled_tasks`, `cancel_scheduled_task` as AI-callable tools. Persist scheduled tasks to `~/.mercury/schedules.yaml`. Restore on startup. Tasks fire as internal (non-channel) messages through the agent loop.
- **Consequence**: Mercury can autonomously schedule work. Tasks survive restarts. Internal execution keeps scheduled tasks invisible to channels unless the agent explicitly sends output.

## ADR-009: Daemonization via Custom Hybrid Approach

- **Context**: Mercury runs 24/7 but only in foreground mode. Closing the terminal kills the process, breaking Telegram, scheduled tasks, and heartbeat. Non-technical users should not need to install PM2/forever/systemd scripts manually.
- **Decision**: Build a custom hybrid daemon manager natively into Mercury. No external dependencies. Uses three layers:
  1. **Background spawn** — `child_process.spawn({detached: true})` + PID file + log redirect. Activated via `mercury start -d`.
  2. **Watchdog** — Built-in crash recovery with exponential backoff (1s base, 1.25x, max 10 restarts/60s). Only active in daemon mode.
  3. **Platform service generators** — `mercury service install` detects OS and generates the appropriate config: `systemd --user` unit on Linux, `~/Library/LaunchAgents` plist on macOS, startup shortcut on Windows. No root needed on Mac/Linux.
- **Alternatives considered**:
  - `node-windows/mac/linux` trio — partially unmaintained, requires sudo on Mac, node-linux is dead
  - PM2 as dependency — 15MB, 50+ deps, AGPL-3.0 license
  - PM2 as user install — requires non-technical users to learn a separate tool
  - `forever` — officially deprecated by its own maintainers
  - Native detached only — no crash recovery, no boot startup
- **Consequence**: Zero external dependencies for core daemonization. Boot services are user-level (no sudo on Mac/Linux). Windows gets background mode + documented PM2 path. Foreground mode unchanged — daemon mode is opt-in. In daemon mode, CLI becomes log-only; Telegram (or other remote channels) is the interactive interface.

## ADR-010: Second Brain — SQLite-backed autonomous structured memory

- **Context**: Mercury needs a persistent user model that learns from conversations over time. The previous LongTermMemory (flat JSONL) is too simple — keyword-only search, no structure, no merge, no conflict handling, no tiering. A second brain was partially implemented (second-brain-db.ts for SQLite, user-memory.ts for JSON) but both were disconnected dead code.
- **Decision**: Build a unified second brain using SQLite (better-sqlite3) as the storage backend with the UserMemoryStore business logic layer. Key principles:
  - **Autonomous**: No review queue, no user approval. Memories are stored, merged, and de-conflicted automatically via confidence scores. Weak memories survive with low scores and decay naturally.
  - **Automatic conflict resolution**: When a polarity conflict is detected (e.g., "prefers X" vs "does not prefer X"), the higher-confidence memory wins silently. Equal confidence → newer wins.
  - **Automatic tiering**: Memory types like goals and projects start as `active` (time-bound); identity and preferences start as `durable`. Memories reinforced 3+ times are promoted from active to durable.
  - **Staleness pruning**: Active inferred memories not seen in 21 days are dismissed. Durable inferred memories with no reinforcement in 120 days have their confidence decayed; below 0.3 they are dismissed.
  - **Invisible to the user**: Memory extraction runs as a fire-and-forget background process after the response is sent. No tool calls in the agentic loop, no status messages. The user never waits.
  - **10 memory types**: identity, preference, goal, project, habit, decision, constraint, relationship, episode, reflection.
  - **FTS5 full-text search** for the `/memory search` command.
- **Alternatives considered**:
  - JSON-only (UserMemoryStore as-is) — good logic but no search, scales poorly
  - SQLite-only (SecondBrainDB as-is) — good storage but no merge/conflict/reflection logic
  - Vector embeddings — overkill for current scale, adds heavy dependency
- **Consequence**: SQLite with WAL mode gives fast reads for prompt injection (microseconds). FTS5 enables fast search. The business logic (merge, conflict, reflection, tiering, staleness) is inherited from UserMemoryStore. One native dependency (better-sqlite3). The user's only controls are: observe (overview, recent, search), pause/resume learning, and clear all.

## ADR-011: Conscious/Subconscious Memory Model

- **Context**: The original second brain used a hard cap of 50 memories with staleness-based pruning that permanently deleted memories. This caused irreversible data loss — a 3-month-old project goal that was still relevant would be destroyed after 21-120 days of not being referenced. The cap was a blunt instrument on top of an already precise scalpel (merge, conflict resolution, confidence decay).
- **Decision**: Remove the hard cap entirely. Replace staleness-based deletion with a conscious/subconscious two-layer model. Memories that haven't been seen in 30 days move from conscious to subconscious (scope change, not deletion). Subconscious memories can be recalled to conscious when they match a query strongly. Nothing is permanently deleted except via explicit user action or conflict resolution.
- **Key changes**:
  - **Removed**: `SECOND_BRAIN_MAX_RECORDS` config, `enforceMaxRecords()` method, `pruneStale()` method
  - **Added**: `subconscious` as a third scope value (alongside `active` and `durable`)
  - **Added**: `moveToSubconscious()` — moves memories not seen in 30 days to subconscious scope
  - **Added**: `searchSubconscious()` — FTS5 search on subconscious memories
  - **Added**: `promoteToConscious()` — promotes a subconscious memory back to active/durable
  - **Added**: Conditional subconscious recall in `retrieveRelevant()` — searches subconscious only when conscious results are weak (<3 results with healthScore > 0.5)
  - **Added**: Separate subconscious scoring formula with keyword match weighted at 0.30 (vs 0.10 for conscious)
  - **Changed**: All conscious-only queries (`getActive`, `getByType`, `searchRelevant`, `totalActive`, `countByType`) now filter `scope IN ('active', 'durable')`
  - **Changed**: `prune()` return type changed from `{ activePruned, durablePruned, promoted }` to `{ movedToSubconscious, promoted, hardDeleted }`
  - **Changed**: Confidence is frozen when a memory enters subconscious — no further decay
  - **Changed**: `memoryHealthScore()` gives a -0.2 penalty to subconscious scope
- **Staleness threshold**: Flat 30 days regardless of evidence kind or scope (previously 21d active/inferred, 42d active/direct, 120d durable/inferred)
- **Recall mechanism**: Shared budget — subconscious recalled memories compete for the same 5 slots / 900 chars as conscious memories
- **Alternatives considered**:
  - Keep the 50 cap but remove hard-delete — still limits knowledge breadth
  - Increase cap to 200 — more headroom but still arbitrary
  - Tier-based caps (e.g., 20 durable + 30 active) — more complex, harder to tune
- **Consequence**: No memory is ever permanently lost to time. The subconscious layer archives everything, and the recall mechanism surfaces dormant memories when context demands it. The 30-day threshold is configurable and the recall scoring weights can be tuned based on real-world usage.

## ADR-012: Mercury Bots — persistent persona-scoped agents, in-process

- **Context**: Mercury needs a second agent kind alongside the main conversational agent: multiple persistent "bots" (marketing, research, publisher, …), each with its own character, model, scoped memory, and tool permissions. Bots must never block the main agent loop, never prompt the user at runtime, respect low-end hardware (Termux/RPi), and never lose work. Competitor research (Hermes Agent profiles, OpenClaw gateway lanes, Grok-on-X prompt templates + Automations) and Mercury's own architecture audit (see `BOTS-ARCHITECTURE.md`) inform the design.
- **Decision**:
  - **Bot = profile dir + runtime**: `~/.mercury/bots/<botId>/` holds `bot.yaml`, `persona.md`, `permissions.yaml`, `.env` (mirrors Hermes' profile primitive; persona as markdown like soul files).
  - **In-process execution**: bots run as async coroutines in a `BotManager` with a durable SQLite lease queue (`~/.mercury/bots/queue.db`) — never through `Agent.processQueue`, never one thread/process per bot (unaffordable on Termux; per-bot `worker_thread` isolation is an opt-in P2 escape hatch).
  - **Full state isolation per bot**: own `CapabilityRegistry` + `PermissionManager` (fixing sub-agents' shared-registry hazard), own provider/model resolution, own memory namespace via `UserMemoryStore` `userKey` (default scope `own`; `none`/`shared-read` configurable).
  - **Fail-closed autonomy**: no interactive approvals inside bot turns — permission questions auto-deny and journal; deny-list beats allow-list; no allow-all inheritance; token/step budgets are hard stops.
  - **Never-fail contract**: durable enqueue-before-ack, lease-based claiming with expiry requeue, failure-typed retries (transient → backoff; denials/injection-suspect → DLQ, never retried), throttled supervisor restarts with exit-code semantics, idempotency keys, run journal + replayable DLQ.
  - **Bot↔bot comms**: fire-and-forget mailbox (`bot_send`, delivery receipts, typed failure codes), bridged cross-instance via the existing Cloud `agent.message.relay`. Cron routines (separate lane) in P0.
  - **Surfaces**: `/bots` TUI command, Hono HTTP API module, Mercury Cloud `bot.*` commands, Telegram ingress; generic webhooks in P1.
- **Alternatives considered**:
  - Hermes-style process-per-bot / warm process pool (~60MB/bot) — clean isolation but unaffordable on Termux/Pi; kept as P2 opt-in only
  - JSON-file lease queue — zero native deps but weak concurrent-writer semantics vs SQLite leases
  - Direct nested bot invocation (simpler reasoning) — couples runtimes, deadlock-prone with cyclic links
- **Consequence**: Bots share the process (cheap: dozens on a Pi) but not state; the main agent's serial queue is untouched; all bot state survives crashes via the queue + journal. Sub-agent model/registry hardcoding (`providers.getDefault()`, shared registries) gets generalized as a side effect. Requires per-provider wire-shape tests for the bot LLM path (LiteLLM/LM Studio are OpenAI-compat chat).

## ADR-013: Atomic Chat as a first-class local provider

- **Context**: PR #90 (yanalialiuk) adds Atomic Chat (atomic.chat) as a local OpenAI-compatible provider, defaulting to `http://127.0.0.1:1337/v1`, mirroring the Ollama Local pattern. Security review found no vulnerabilities: no new dependencies, no secrets, base URL passes `validateBaseUrl`, model discovery reuses the existing OpenAI-compat catalog fetch, and the web server that accepts `baseUrl` binds to 127.0.0.1 only — same by-design trust boundary as `ollamaLocal`/`lmStudio`.
- **Decision**: Accept and maintain. Adapted on merge: `atomicChat` routed through `fetchOpenAICompatModels` (without dragging `lmStudio` off its dedicated fetcher), registered in `getPreferredModelsForProvider`, and treated as keyless in the web provider test endpoint. Merge commit authored by Mercury, feature commit retains the original author.
- **Note**: originally numbered ADR-012 in the PR-merge sequence; renumbered on the Mercury-bots merge, which independently reached ADR-012 for the Bots subsystem (kept — referenced throughout `BOTS-ARCHITECTURE.md` and the bots implementation).
- **Consequence**: Mercury now supports four keyless local providers (Ollama Local, LM Studio, LiteLLM, Atomic Chat). Maintenance owned by Mercury: keep `atomicChat` wired into any new provider surface (config, registry, web API, catalogs, docs), and revisit the SSRF posture if the web server is ever exposed beyond 127.0.0.1.

## ADR-014: Adopt PR #126 — AppleDouble-free web archive and hard `allowedTools` enforcement

- **Context**: PR #126 (SeashoreShi) fixes issue #122: macOS release builds produced `web.tar.gz` containing an AppleDouble entry (`._web`) because `web/` carries xattrs. bsdtar hides the entry from `tar -tzf` so build-time verification never saw it, but GNU tar lists it and `install.sh`'s `^web/` path guard rejected the asset — breaking `mercury update` on Linux. The PR also upgrades sub-agent `allowedTools` from advisory (prompt text only — the model still received every tool) to a hard runtime filter via a new `filterToolsByAllowlist` util.
- **Decision**: Accept and maintain. Verified empirically on macOS before merge: an xattr-bearing `web/` directory produced `._web` in the archive without `COPYFILE_DISABLE=1` and nothing with it. Full suite green (487 tests), `tsc --noEmit` clean. The allowlist change is a security positive (defense in depth — children can no longer invoke tools outside their allowlist, e.g. `list_agents`/`stop_agent`); the runtime filter subsumes the prompt-text filtering in `sub-agent.ts` line 516, which remains as harmless documentation. Merge commit authored by Mercury, feature commits retain the original author.
- **Consequence**: Release archives stay safe for GNU tar consumers; sub-agent tool scoping is now enforced at the SDK boundary rather than trusted to the model's cooperation. Maintenance owned by Mercury: any new tool surface exposed to sub-agents must respect `resolveTools()` (not `capabilities.getTools()` directly), and release builds on macOS must keep `COPYFILE_DISABLE=1` — re-verify archive contents with GNU tar or the `verify-standalone-release.cjs` path check before publishing.

## ADR-016: Argv-lane auto-approval and per-agent permission contexts

- **Context**: Ask Me mode auto-approved a list of "safe read" commands by matching regex patterns against the command string, then ran the string through `sh -c` with the daemon's `PATH`. Every fix to that classifier (find action flags #71/#77/#101, redirection #72/#82, variable expansion #76/#80, residual `find -fprint0`, `rg --pre`, `git --output`/`--ext-diff`) left the class open, because the check and the shell parsed the string differently, and an allowlisted name resolved through a mutable `PATH` (#103). Separately, channel, allow-all, skill elevation and session scopes were mutable fields on the one `PermissionManager` shared by the main agent and every sub-agent; an internal (scheduled) turn switched allow-all on for its duration and a concurrently running sub-agent inherited it (#75/#99 residual), a sub-agent's `use_skill` elevated the main agent, and the `/` scope an internal turn added was never removed.
- **Decision**:
  - **Two shell lanes.** The *argv lane* (`src/capabilities/shell/argv-lane.ts`) auto-approves only commands that a strict POSIX tokenizer turns into argv without meeting any shell syntax (it rejects `$`, backticks, `~`, redirection, pipes, lists, unquoted globs, `!`, `#`, subshells, env-assignment prefixes), whose `argv[0]` is a bare name on `ARGV_ALLOWLIST`, whose flags pass that program's policy (`SIDE_EFFECT_FLAGS` as the deny list over quote-removed argv, plus positive rules for `git` — read subcommands only, nothing before the subcommand — `git branch` listing, `ps` without `e`/`E`, `rg -z`, `tree -R`), whose path arguments stay inside the tool cwd or a readable scope, and whose binary exists in the pinned directories. It executes with `execFile(absBinary, argv, { cwd, env: minimalEnv(), shell: false })`; git gets `-c core.fsmonitor=false -c core.pager=cat --no-pager` and `--no-ext-diff --no-textconv`. `cd` runs in-process. Everything else is the *approval lane*: the user sees the exact string and, once approved, it may run through the shell (still via execFile when it is expressible as argv). Pipelines of read-only commands go to the approval lane — running each stage via execFile and piping in-process was rejected as more code and more policy surface for a convenience.
  - **Pinned binaries.** Allowlisted programs are resolved once at startup from `/usr/bin`, `/bin`, `/usr/sbin`, `/sbin`, `/usr/local/bin`, `/opt/homebrew/bin` (Windows: `System32`, `Program Files\Git\cmd`), never `process.env.PATH`; world-writable binaries are skipped. The git read tools use the same pinned git. Service files write a fixed `PATH` (system dirs plus the node binary's directory); on Windows, where Task Scheduler XML has no environment block, the `--daemon` process pins its own `PATH`.
  - **Immutable per-agent contexts.** `PermissionContext { channelType, channelId, senderRole, autoApprove, autoApproveOrigin, allowedTools, scopes, elevated }` is frozen. Sub-agents run under their own context through `AsyncLocalStorage` (`PermissionManager.withContext`), derived at spawn time by `deriveChildContext` (child ⊆ parent: tools intersected, scopes covered, no elevation, allow-all only from a user-chosen *session* grant). The supervisor stores the snapshot on `SubAgentConfig.permissionContext`, so a queued agent keeps it. The main agent's messages are serialised, so its context stays the root one; internal turns layer a turn grant (`beginTurnGrant`/`endTurnGrant`) over it that children neither see nor inherit. The legacy setters remain as shims that replace the calling agent's context. `AsyncLocalStorage.run` is used rather than `enterWith`, which on Node 20 leaks a store into the caller's continuation.
- **Alternatives considered**: hardening the regex classifier further (the approach that kept failing); a full shell parser (bash-compatible parsing is large and still has to agree with the real shell); capability tokens passed explicitly through every tool factory (correct but touches every tool; ALS gives the same isolation behind the existing API); a separate `PermissionManager` per sub-agent (approval memory, the ask handler and manifest persistence would fork).
- **Consequence**: The auto-approved path no longer involves a shell or `PATH`, so redirection/expansion/chaining/PATH-substitution bypasses do not apply to it; the remaining risk is an option of an allowlisted program that the flag policy misses. Some commands that used to run silently now prompt: pipelines and `&&` chains of read-only commands (including `cd dir && ls`), quoted absolute paths outside the workspace (`cat "/etc/passwd"`, which the old regex path gate missed), `ps -ef`/`ps e`, tools not installed in the pinned dirs (e.g. `rg` under `~/.cargo/bin`), and Windows `dir`/`type` (cmd builtins). Bare `ls`, `git status` and similar now auto-approve (the old `cmd *` patterns needed an argument). On the internal channel `requestApproval` approves only under allow-all. Maintenance owned by Mercury: new auto-approved programs go into `ARGV_ALLOWLIST` with a policy and a test row; never add a shell-dependent fallback to the argv path; any new agent-like runner must enter `withContext` with a derived context.

## ADR-017: Vendor the patched Ink renderer

- **Context**: Mercury's TUI depends on seven fixes to ink 5.2.1 (Yoga free-node hygiene, `<Static itemKey>`, freeze gate, live-region guard, diff-render, resize invalidate and — new here — hardware cursor positioning for IME, #41/#66). Until now they were applied to `node_modules/ink` by `postinstall` (`patch-package || apply-ink-patch.cjs || echo`). That path failed silently on `--ignore-scripts` installs, npm policies that block lifecycle scripts, hoisted installs, and Termux containers without `patch-package`; the stock renderer then capped the transcript at ~100 messages and re-exposed the Yoga WASM crash (ROADMAP P0.9, P2.4). `ink` was a tsup external, so even the standalone binaries depended on whatever ink was on disk at build time.
- **Decision**: Commit the patched build to `vendor/ink/` (runtime files only: `build/` without source maps, a trimmed `package.json`, `license`) and bundle it: tsup aliases `ink` → `vendor/ink/build/index.js` with `noExternal: ['ink']`, vitest aliases the same path, and `tsconfig` `paths` point the types there. The files are generated, never hand-edited: `scripts/vendor-ink.cjs` verifies the stock tarball's registry integrity, copies it, runs the hunks in `scripts/apply-ink-patch.cjs` (the single source of truth), stamps `inkPatch.vendored = true`, and rewrites `patches/ink+5.2.1.patch` as the stock-vs-vendored diff for review. `--check` rebuilds into a temp dir and fails on any byte difference (run in CI's pack-verify job). The postinstall step is removed; `post-build.cjs` and `verify-package.cjs` fail if `dist/index.js` imports `ink` at runtime or lacks the patch markers. `ink-patch-check` judges a vendored build by its runtime globals only and reports `source: 'vendored'` (`mercury doctor`: "vendored (patched ink 5.2.1 bundled)").
- **Alternatives considered**: keep postinstall and harden it (still depends on lifecycle scripts running); publish a fork as `@cosmicstack/ink` (adds a release pipeline for a package whose fixes we want upstream anyway); upgrade to ink 6 (React 19 migration, and the same fixes would still be needed).
- **Consequence**: Every install path — npm with or without scripts, Termux, Bun binaries — runs the identical patched renderer. `ink` stays in `dependencies` for now, used only for its transitive packages at build time; moving it to `devDependencies` (and dropping `patch-package`) needs a lockfile regeneration and is left as a follow-up. Two bundling details: ink's DEV-only React DevTools module is replaced by an empty stub (esbuild would otherwise inline `react-devtools-core`, which crashes at load), and the bundle banner defines `require` via `createRequire` because ink's CommonJS dependencies require node builtins. Upgrading ink means: bump `INK_VERSION`/`INK_INTEGRITY` in `scripts/vendor-ink.cjs`, re-anchor the hunks, regenerate, and review the patch file. Each hunk's rationale and upstream status is in `docs/ink-patch.md`.

## ADR-018: SQLite backend selection: better-sqlite3 → bun:sqlite → node:sqlite → JSON

- **Context**: Four stores depend on SQLite — Second Brain (`src/memory/second-brain-db.ts`), the bots job queue (`src/bots/queue.ts`), boards (`src/core/board-db.ts`) and the cloud pool-search cache (`src/cloud/pool-search.ts`). Each carried its own `require('better-sqlite3')` probe. The standalone binaries (`bun build --compile`) bundle better-sqlite3's JavaScript but not its native addon, so inside a binary every probe failed on every target: Second Brain was silently disabled and bots/boards fell back to JSON (ROADMAP P1.9, §F, #96). Toolchain-less npm installs (Termux, no compiler) hit the same wall. Meanwhile both runtimes ship an embedded engine — `bun:sqlite` in Bun and `node:sqlite` (`DatabaseSync`) in Node ≥ 22.5 (unflagged in 22.13 / 23.4) — with the same synchronous shape better-sqlite3 has.
- **Decision**: One shared driver, `src/utils/sqlite-driver.ts`, exposes the minimal synchronous API the call sites already use (`openSqlite` → `prepare().run/get/all`, `exec`, `pragma`, `transaction`, `close`) and selects a backend once per process, in this order: **better-sqlite3** (when it loads and opens a file — the npm default, zero behaviour change: statements are handed through untouched) → **bun:sqlite** (when `process.versions.bun`) → **node:sqlite** (Node ≥ 22.5) → **none**, in which case `openSqlite()` returns `null` and callers fall back to JSON exactly as before (Second Brain and the pool cache stay disabled; the queue and boards use their JSON stores). Engines are loaded with a `createRequire` string require so tsup/tsc never resolve `bun:sqlite`/`node:sqlite` (both are also tsup externals). The driver normalises the engine differences that would otherwise be silent data bugs: bun:sqlite binds NULL for bare named keys unless they carry the `@`/`:`/`$` prefix and returns `null` from `get()`; node:sqlite rejects `undefined`/boolean bindings, throws on named keys the SQL does not mention, returns null-prototype rows, has no `transaction()` and throws on double `close()`. `MERCURY_SQLITE_BACKEND=better-sqlite3|bun:sqlite|node:sqlite|json` forces a backend; `describeSqliteBackend()` reports the probe outcome and `mercury doctor --storage` prints backend, DB paths, sizes, row counts and a loud warning when storage is JSON-only. `isBetterSqlite3Available()` remains as a deprecated alias of `isSqliteAvailable()` so web/API callers keep working.
- **Alternatives considered**:
  - Shipping better-sqlite3's prebuilt `.node` per target next to the binary — doubles the release matrix, needs a loader path per OS, and still leaves toolchain-less npm installs broken.
  - sql.js (WASM) as the universal engine — asynchronous init, whole-file-in-memory, no WAL; already used only as the dashboard's read-only fallback and unsuitable as a durable write path for the queue.
  - Making JSON the only store — loses FTS5 search for Second Brain and the lease semantics the bots queue relies on.
- **Consequence**: Standalone binaries get Second Brain, bots and boards on bun:sqlite with no native addon; Node 22.13+ installs work without a compiler; Node 20 keeps better-sqlite3 (a single process never mixes engines, but the files are plain SQLite so switching runtimes keeps the data). Node 22.5–22.12 only expose node:sqlite behind `--experimental-sqlite`, and Node 22.x prints one `ExperimentalWarning` when it loads. The driver's contract test (`src/utils/sqlite-driver.test.ts`) runs the same assertions against every engine the test process can load — CI should run it under Node 20, Node 22+ and `bun test` (P2.6). FTS5 is required from every engine (Node's and Bun's builds ship it). New SQLite call sites must go through the driver, bind named parameters with bare keys, and never assume `get()` returns `null`.

## ADR-019: Move the vendored renderer to ink 8; require Node 22

- **Context**: ADR-017 vendored ink 5.2.1 with seven Mercury hunks (eight after synchronized output). Upstream reached 8.0.0 with most of that work done properly: incremental rendering, synchronized output, a cursor API, Yoga free-node hygiene, scrollback-preserving fullscreen handling, and dozens of `<Static>`, input, CJK-text and Windows fixes Mercury did not have. Each ink upgrade on the old base meant re-implementing those by hand. Ink 7+ requires Node 22 and ink 8 requires React 19.3.
- **Decision**: Vendor ink 8.0.0 (same pipeline as ADR-017) and keep only what upstream still lacks: `<Static itemKey>`, the freeze gate, the live-region guard (trim instead of writing an over-tall frame, which on ink 8 pushes copies of the live region into scrollback), and a small cursor-anchor hunk that resolves Mercury's `internal_cursor` cell after layout and feeds it to ink's own `setCursorPosition`. Mercury turns on `incrementalRendering`, and after the output wrapper sheds writes it calls `instance.clear()` so the next frame is a full repaint. React moves to 19.3; `engines.node` to `>=22`; the build target to `node22`; CI drops Node 20. The bundle banner exits with a clear message on Node < 22 (Bun is exempt) instead of failing at the first render.
- **Alternatives considered**: backport ink 6–8 fixes into the 5.2.1 fork one by one (rebuilds ink 8 by hand, and every fix touches internals that changed); move to OpenTUI (native renderer, but needs Node ≥ 26.4 with `--experimental-ffi` or Bun, has no Android build for Termux, and is pre-1.0); stay on ink 5 and Node 20 (Node 20 reached end of life in April 2026).
- **Consequence**: The patch shrinks from about a thousand lines to 168 (`patches/ink+8.0.0.patch`). The same four changes are kept as TypeScript commits on the `mercury` branch of the public fork [cosmicstack-labs/ink](https://github.com/cosmicstack-labs/ink), for review, rebasing and upstream proposals; Mercury still vendors from the stock tarball plus the applier, and no package is published from the fork. Node 20 users must upgrade before installing; `mercury doctor` and the docs say Node 22. Hardware-cursor and live-region tests now assert the result on an emulated terminal (`src/ui/vt-screen.ts`) instead of exact escape bytes, so they survive ink's encoding choices. The SQLite driver keeps better-sqlite3 first; Node 22.13+ also has `node:sqlite` (ADR-018).

## ADR-020: Bot turns are governed; runs are judged by their trace

- **Context**: Eleven days of two real fleets (13 bots, ~1,150 runs): 617M input tokens, a median turn of 750k tokens and a maximum of 6.6M, 38% of lead runs failed, and most output was notes about earlier runs ("records", "receipts", "mirror certs") — 372 of 637 files in the shared folder. Causes: no per-turn cap and no context compaction (25 steps × 6 continuations, every step re-sending every tool result); cron and self-schedules firing regardless of whether the bot was busy or anything had changed, with bot-created routines unbounded (one bot made a `*/5` routine whose prompt said "DO NOT EXECUTE"); 900 chars of memory, so the bot's only continuity was files it wrote and re-read; free-text comms with no fan-in; `terminated` and other network cuts classified permanent (135 dead-letters); finals hidden in `~/.mercury/bots/outputs/<botId>/` split across ten crew folders, never mentioned at onboarding; "Full access" plus relative paths resolving against the daemon's cwd, so a bot wrote into whatever repo the daemon was started from.
- **Decision**:
  - **Turn governor** (`bot-turn.ts`): hard caps per turn (300k tokens, 20 minutes; per-bot `autonomy.maxTokensPerTurn` / `maxTurnMinutes`), tripped through a local abort chained to the halt signal. A tripped cap is terminal (`turn_budget` / `turn_time`) but not an escalation: settled done, no DLQ, no needs-you, one owner notice per bot per day. Context is compacted on every step via the SDK's `prepareStep`: the newest 8 tool results stay verbatim (24KB each), older ones become a stub.
  - **Budgets by default** (`bot-manager.ts`): the per-bot daily cap falls back to `bots.suggestedDailyTokenBudget` (5M); `dailyTokenBudget: 0` is the only way to be unlimited. A fleet-wide `bots.fleetDailyTokenBudget` (20M) pauses every bot for the day. 80% warns once.
  - **Routine gate**: a cron tick is rejected (`busy`, `too_soon`, `routine_paused`) rather than queued when the bot has queued or running work, when the routine ran within `minIntervalMinutes` (default 30), or when the routine is paused. Delegated tasks and chat are never gated. `bot_schedule` refuses routines more frequent than 30 minutes, more than 3 per bot, and follow-ups under 10 minutes.
  - **Outcome verdict**: each run carries an expectation set by the manager from its trigger — `work` (cron, self, API), `message` (chat, delegated task), `check` (bare mailbox wake, or a routine declaring `expects: check`). The turn's tool trace yields `deliverable | action | delegated | message | none`; a file write counts as an action only outside the sandbox roots, a command only if its head is not read-only, a delivery always. A `work` run at `none` receives one nudge (at most 8 steps) and is then journaled as it is. The reply's own claims are checked against the trace (`claimedWithoutAction`). Three consecutive `none` runs pause the routine (`routine-state.json`); `/bots start` clears it.
  - **Shared-folder budget**: the bot's write tools are wrapped for the turn; writes into `_shared/` warn past 2 files / 32KB and are refused past 6 / 128KB. The private workspace is not limited.
  - **Deliverables** (`BotStore.deliverablesDir`): `<root>/<Bot name>/` for leads and solos, `<lead>/work/<crew>/` for crew; the root defaults to the platform Documents folder (Termux shared storage; `<MERCURY_HOME>/deliverables` when a custom home is set, so tests and the eval harness never touch a real Documents folder), overridable with `bots.deliverablesDir`. `bot_deliver` takes `title` and `final`; crew cannot produce finals; files are named `YYYY-MM-DD <title>.<ext>` and the folder keeps a README index. The path is in the bot's system prompt, the onboarding messages, the roster and every delivery notice. The legacy `outputs/` zone is migrated once at startup.
  - **Failure classes**: `terminated`, socket closes and interrupted streams are `provider_timeout`; the SDK's "No output generated" is `provider_empty`; both retry. Stream `error` parts are captured so the real provider error is classified. Retry wrappers are unwrapped before classification.
  - **Journal v2 + transcripts**: `turnStartedAt`, `steps`, `toolCalls`, `peakInputTokens`, `outcome`, `deliverables`, `claimedWithoutAction`, `routineId`; a compact JSON transcript per run under `transcripts/` (retention `transcriptRuns`, default 50).
  - **Anchoring and scanning**: the bot registry's cwd is the bot's workspace; the roster scan descends only into profile dirs and never into `sandbox/`, `outputs/`, `skills/`, `transcripts/`.
- **Alternatives considered**: judging runs by the reply text (what the bots were already gaming); a cheaper model for routines instead of a gate (still 100% duty cycle); keeping deliverables under `~/.mercury` with a symlink (hidden folders are the problem, not the path); per-bot process isolation (unchanged: cost is the issue, not isolation).
- **Consequence**: An idle fleet costs nothing; a busy one is bounded per turn, per bot and per fleet. A bot that narrates instead of delivering is visible in the journal within a run and paused within three. Owners open one folder per fleet. Existing bots change behaviour: cron ticks are now skipped when busy or too soon, every bot gets a 5M/day cap unless set to `none`, and the article-writer-style "every 10 minutes" persona is still accepted but can only fire every 30. Wave 2 (typed task/result protocol with fan-in, bot memory extraction, pipelines as data) builds on the outcome verdict and the deliverables folder.

## ADR-021: Fleet work is typed; leads are woken once; bots remember

- **Context**: After ADR-020 bounded the cost of a turn, the remaining waste was structural. A lead delegating to N crew got N free-text mails and ran N full turns to read them; results were 4,000-character strings a lead had to parse; nothing recorded what a task was, whether it was done, or where its output went; a replayed delegation turn re-dispatched; a fleet's standard job (research → draft → check → voice → package) needed a lead turn between every stage, each re-reading everything. Bots had 900 chars of memory retrieval and no write path, so continuity meant files — the "records about records" of ADR-020.
- **Decision**:
  - **Tasks** (`src/bots/tasks.ts`): a durable, typed unit of delegated work — requester, assignee, goal, acceptance, optional pipeline stage, status (queued → running → done | failed | halted | cancelled), job id, and a typed result (outcome, deliverables, summary, reason). Grouped in **batches** with a wake policy (`all` | `each`) and a deadline (default 120 minutes). Storage is one JSON file beside the queue (atomic rename): volume is small and it works wherever the JSON queue works. Open tasks are deduplicated by (requester, assignee, goal). Settled tasks are pruned after seven days; the journal keeps the run.
  - **Fan-in** (`BotManager.delegate` / `notifyBatch`): the crew's finished run settles its task; the requester is woken with a digest only when the batch is complete (`all`), per task (`each`), once when the deadline passes with work still open, and once per straggler after that. Digests come from a `fleet` sender, never as crew mail, and never reach the owner's chat. `dispatchTask` (used by `bot_send` task) is a batch of one. The 30-second due-sweep also checks deadlines.
  - **Pipelines** (`manifest.pipeline.stages`): data, not prose. `runPipeline` starts stage 0; each settled stage starts the next with the previous result as hand-off (`{{previous}}` resolves to delivered paths or the summary); a failed stage ends the run; the lead is woken once at the end; a `final` stage's deliverables are moved from `work/<crew>/` to the top of the fleet folder (`promoteDeliverable`).
  - **Continuity**: every turn's prompt carries the last five journal rows (time, trigger, state, outcome, delivered file or summary) and the bot's own working-state note (`bot_state`, 1,500 chars, overwrite-only, `state.md`). After a completed run with an outcome, `extractBotMemories` asks the bot's provider for 0–3 durable facts and stores them through `UserMemoryStore.remember` in the bot's namespace (`memory.learn: false` opts out; the daily budget applies).
  - **Crew lane**: `resolveProvider` sends a crew bot with no provider of its own to `bots.fleets.crewProvider` when set.
- **Alternatives considered**: tasks as rows in the SQLite queue (two backends to extend, no gain at this volume); waking the lead per result with a smarter prompt (still N turns); a scheduler-driven pipeline outside the task model (two orchestration paths); summarising the whole journal into the prompt (unbounded — five rows is the budget).
- **Consequence**: A fleet of five crew costs one lead turn to dispatch and one to synthesise, not seven. Pipelines run with zero lead turns in the middle. A bot's continuity is three things it never has to write: the journal digest, its note, and its memory. `bot_send(task)` callers see a digest instead of "✅ Task complete (job …)"; existing tests were updated accordingly. Wave 3 (cost views, run viewer, fleet kill switch, onboarding presets) is UI on top of this data.

## ADR-024: One runtime owns the fleet — the terminal attaches

- **Context**: `mercury` with no daemon ran `autoDaemonize(); await runAgent();` — it spawned the daemon and then booted a second, full runtime in the foreground process. Both constructed a `BotManager` on the same `queue.db`, both registered the Telegram channel (Telegram answers 409 "terminated by other getUpdates" to competing pollers — nine such conflicts in one day's daemon-error.log), and the foreground copy ran bot turns, tool executions and context compaction on the thread that renders the TUI. Once bots were made always-alive (liveness contract, §2.14), that second copy had enough work to make typing and menus visibly lag on every machine. A port conflict (a stale global install holding :6174) made the "heal" path take the same route on every launch.
- **Decision**: One process is the runtime. `bootDaemonThenAttach()` replaces spawn-then-boot at launch and in recovery: spawn the daemon, attach to it (`runAttach` now waits for the attach token and tolerates a token rotated during boot); only when no daemon can run here (Termux, unsupported platform) does the terminal become the runtime. A foreground runtime that finds a live daemon (`daemonOwnsRuntime`: `mercury code`, an attach that could not connect) wires the CLI channel only (`ChannelRegistry({ cliOnly })`), creates no `BotManager`, and does not bind the web port — it is a terminal for the main agent. The event loop is measured (`monitorEventLoopDelay`): `/api/health` reports `loopLag`, and stalls ≥250 ms are logged.
- **Also**: the login service must launch *this* install. `serviceDrift()` compares the plist/unit's program with the running binary; `autoDaemonize` re-points a drifted service (macOS unloads the old label first — a loaded label ignores a rewritten plist and KeepAlive keeps the old daemon alive; Linux restarts the unit), `mercury doctor` reports it, and the attach "foreign port" message names it. On the reporting machine the LaunchAgent still launched the npm-global 1.3.0; that daemon owned :6174 for a day while every `mercury` launch healed around it.
- **Consequence**: Bots and channels run exactly once, in the daemon, on their own thread; the TUI process renders keystrokes and nothing else. The attach TUI is what most sessions see (the daemon auto-starts on login), so parity gaps in it — TUI-only bot threads (`/bots open`), the `/telegram` menu — are now visible and worth closing. Lag has a number: if `loopLag.maxMs` is high in the daemon, something in a bot turn is synchronous and should move off the thread.

## ADR-025: Optional features ship as plugins, isolated and hot-pluggable

- **Context**: Features only some people want (WhatsApp calls, #202; integrations with heavy native pieces) were heading into the single binary, making it bigger and riskier for everyone (#203). A plugin system had to keep Mercury stable when a plugin is bad, and had to work from the compiled binary. Spikes showed that a `bun build --compile` binary can `import()` JS from disk but cannot resolve packages for it. They also showed that `BUN_BE_BUN=1 <binary> script.js` runs scripts without a system Node.
- **Decision**: Plugins live in `~/.mercury/plugins`. Each one is either an *in-process* single-file ES module, given a scoped `PluginContext`, or an *out-of-process* MCP server over stdio, supervised with restart backoff.
  - **Contract**: Frozen manifest v1 and Plugin API 1.0. Minor versions only add; a major version is supported for at least two Mercury minors.
  - **Isolation and hot plug**:
    - A plugin gets only what it declares: tools, commands, network hosts (through the SSRF guard) and secrets.
    - Everything made through the context is torn down on disable, so plugins are hot-plugged with no restart.
    - Tools are namespaced `id__tool`. Non-read-only tools need approval.
    - Bots see plugin tools only through an explicit allow entry. Members get none.
    - Built-in command names are reserved.
  - **Self-protection**:
    - Atomic installs with checksum, tree and manifest checks; the previous version is kept for rollback.
    - A cross-process lock.
    - A circuit breaker after 5 consecutive failures.
    - A crash-loop limit.
    - A boot guard that disables the last-changed plugin after two failed starts.
    - Uncaught errors whose stack points into a plugin disable that plugin instead of exiting.
    - `--safe-mode` / `MERCURY_PLUGINS=off`.
  - **Settings**: migrations are declarative (`rename`/`remove`/`mapValues`), so no plugin code runs to migrate, and a backup is kept for rollback.
  - **Dependencies**: No plugin-to-plugin dependencies in v1.
  - **Ownership**: Following ADR-024, only the runtime owner runs plugins. Every other process (`mercury plugins …`, attached terminals) forwards changes over the loopback API. Web mutations are loopback-only.
  - **Authoring**: `init`, `validate` (a conformance kit that starts, inspects, stops and restarts the plugin) and `pack` ship in the binary, so authors need no npm package.
- **Consequence**: The core binary stays the same size; optional features become catalog entries (`mercuryagent.sh/plugins/catalog.json`, checksum-pinned). In-process plugins still share the daemon's memory and event loop: the guards contain errors and timeouts, not a busy loop or a memory leak. Anything heavy or native should be out-of-process, and the docs say so.

## ADR-026: Mercury holds beliefs about its owner, with evidence, and says what it learned

- **Context**: The persona promised "I remember preferences and adapt over time", but memory was a dump: one-exchange extraction with no history and no existing beliefs, a fallback that saved prose (including Mercury's own replies) as the owner's preferences (48% of the store), merging that never fired (evidence count 1 on 865 of 867 rows), conflict handling that hard-deleted on a shared word, a profile the chat model never saw, no trait layer, and nothing ever told the owner. Full evaluation and design: `docs/owner-model.md`.
- **Decision**: A memory is a *belief*: a claim with support/against evidence, a confidence that decays unless re-supported, a context, a validity window (bitemporal, nothing is deleted) and a status (candidate → held → confirmed by the owner; contested; retired). Owner-stated beliefs beat inferred ones. Two loops: per-turn extraction that sees history and existing beliefs and emits belief operations (never prose; assistant text is never a source for owner beliefs), and a periodic reflection pass that infers *working traits* (brevity, autonomy, detail/expertise per domain, decision style, formality, risk per domain, rhythm, values, feedback style) as distributions with evidence, merges, finds contradictions and regenerates an owner brief. The chat model always sees "About {owner}" and "How to work with {owner}" (stable, cached) plus per-turn relevant beliefs. Behaviour-changing learning is announced in one line at the end of the reply and can be undone; contested beliefs are asked about once. The owner can confirm, correct and forget from chat and the dashboard. We do not infer personality types or protected attributes.
- **Consequence**: Mercury changes how it works as evidence accumulates and stops when corrected; the owner can always see why. Existing junk is quarantined, not deleted. Learning costs one small model call per non-trivial turn plus one reflection per hour of activity.
- **One source** (amendment, 2026-10-24): the belief store is the only memory store. `UserMemoryStore` is a facade over it, so every reader and writer (`/memory`, dashboard, `save_memory`/`search_memory`, bots, cloud sync) sees the same beliefs; the legacy `memories` table is a read-only archive (quarantine queue, persons graph). Who the owner is lives in `identity.owner` in the config and is never duplicated as a belief. Upgrades back the database up once before migrating, migrate idempotently and never fail the boot.

## ADR-027: Mercury writes skills for itself, kept apart from the curated ones

- **Context**: Long interactive tasks (a recurring report, a conversion pipeline, a deploy, operating a site or device) were redone from scratch every time, with the same discoveries and the same mistakes. The owner wants Mercury to turn such work into reusable skills — but not a shelf of half-written junk mixed in with the skills they installed on purpose.
- **Decision**: A `create_skill` tool (owner sessions only; stripped for members and bots) saves a procedure that just worked as a *self-made* skill under `~/.mercury/skills/self-made/<slug>/SKILL.md` with `category: self-made`, `origin: mercury`, `made`, `verified`, `uses`, `last_used`. The prompt tells Mercury when to make one (multi-step, repeatable, verified end-to-end) and when never to (one-offs, single tool calls, unverified, credentials). Drafts are validated strictly (slug, description length, ≥1 intent, a real stepwise procedure of ≥200 chars, a verification line, no secrets); a self-made skill never shadows a curated name; saving the same name updates it. They are listed under their own label as unverified until used again; `use_skill` counts uses. Hygiene on the heartbeat: never-used skills go dormant (`.disabled`, not deleted) after 30 days, and the shelf is capped at 40 live skills. `/skills self-made` lists them with use counts and enables, disables or removes them.
- **Consequence**: The second time a long task comes up it is one `use_skill` away, with the pitfalls already written down. Curated and self-made skills never blur: different folder, label, and frontmatter. The owner sees every save in one line and can prune from chat; junk ages out on its own without deleting anything.

## ADR-028: A bot has a face — avatars live in the profile dir

- **Context**: Every surface identified a bot by its id and a two-letter monogram derived from it — dashboard, Android client, TUI — because there was nowhere to put a picture: a profile is `bot.yaml` (identity), `persona.md` (character), `permissions.yaml` (what it may do), and nothing else. A fleet of eight bots is a wall of near-identical monograms, and the phone is where a fleet is actually run (ADR-023).
- **Decision**: An avatar is profile data, not settings. One extension-less file `avatar` in the bot's own profile dir — written through a temp file and renamed so a half-written face never serves, `0600`, replacing any previous one. `GET`/`PUT`/`DELETE /api/bots/:id/avatar`: bytes in as `{ data }` (base64, ≤ 2 MB, png/jpeg/webp/gif decided by the signature, never by the client's label), bytes out with the detected type, an `ETag` for cache validation, and `hasAvatar` on `getStatusSummaries()` so a client needs no probe per bot. A write or a delete rebroadcasts the roster frame, so every open dashboard learns the change at once. Nothing is added to `bot.yaml`: an absent file *is* "no custom avatar", which keeps an exported profile without a face byte-identical, and deleting a bot deletes its face along with the directory.
- **Consequence**: Clients stop inventing identity, and the monogram becomes a fallback rather than the only option. The extension-less name is the point: the format is decided by the bytes, so a webp re-upload can never be served as png because a stale filename said so. Not in this ADR: an avatar for the owner (there is one), generated faces, cropping or thumbnail derivatives — the client scales, and a 2 MB cap keeps that honest.

## ADR-029: MCP client — official v2 SDK, owner-gated tools

- **Context**: Most third-party agent integrations now ship as Model Context Protocol servers, and Mercury had no MCP support at all: tools were the fixed set registered in `CapabilityRegistry.registerAll()`. Phase 1 makes Mercury an MCP client. The SDK options named in the issue had moved on by the time work started. `@ai-sdk/mcp` 2.0.x targets AI SDK 7 (`@ai-sdk/provider` 4.x), while Mercury runs `ai@6`, whose matching line is `@ai-sdk/mcp` 1.0.x. `@modelcontextprotocol/sdk` 1.32 is the maintenance branch. The current official client is `@modelcontextprotocol/client` 2.x. The permission model (ADR-016) has to cover tools whose names, descriptions and results come from a third party.
- **Decision**:
  - **SDK.** Use `@modelcontextprotocol/client` 2.x. Its Streamable HTTP transport takes a custom `fetch`, so the SSRF guard sits in the request path. It refreshes tools on `tools/list_changed` (`listChanged.tools.onChanged`), backs off on stream reconnects, and keeps stdio in a separate `./stdio` entry. The default `versionNegotiation: 'legacy'` (the 2025 handshake) is used for now. Mercury writes its own MCP→AI SDK tool wrapper, because every call has to be wrapped anyway for the permission gate, naming, result caps and schema skipping.
  - **Transports.** stdio and Streamable HTTP. Legacy SSE is left out.
  - **Tool names.** `mcp__<server>__<tool>`. Server ids match `^[a-z][a-z0-9-]{0,23}$`. Tool parts are sanitised to `[A-Za-z0-9_-]` and the whole name is capped at 64 characters. A truncated or colliding name gets a 6-character hash suffix, and a reverse map keeps calls on the original name.
  - **Visibility.** A server's tools are hidden until listed in `tools.allow` (`["*"]` for all). `tools.deny` always wins. Bots, plan mode and channel members get no MCP tools in Phase 1.
  - **Approval.** There is no trust flag. Every MCP call asks in Ask Me mode, and Allow All never covers MCP tools. The only way to skip the prompt is `tools.autoApprove`: exact tool names, no wildcards, set by the owner. A tool that appears later through `list_changed` therefore never inherits approval. A scheduled task or sub-agent started from a chat asks on that chat; a run with nobody to ask (an internal turn, a fail-closed context) may only run `autoApprove` tools. Annotations a server sends, such as `readOnlyHint`, never change permissions.
  - **Process and secrets.** A stdio server starts from the SDK's `getDefaultEnvironment()` plus its own configured `env`, never the daemon's environment, so provider keys loaded from `.env` never reach a third-party process. `${env:NAME}` references are resolved at connect time only, never in `loadConfig`, because `saveConfig` rewrites the whole file and would otherwise write secrets into YAML. Resolved values are registered with the redaction layer.
  - **HTTP.** Requests go through the SSRF guard. Private and loopback targets need a per-server `allowPrivate: true`, which only the owner can set.
  - **Lifecycle.** The process that runs the Agent owns the connections: the daemon (ADR-024), or the terminal where no daemon runs. Servers connect in the background at boot with a timeout, so one broken server never blocks startup or other tools.
  - **Results.** Converted to strings, so the existing compaction can shrink them. Results are capped. Up to 4 supported images per call are held by tool call id and attached in `toModelOutput` through the helper the plugin bridge also uses (`src/capabilities/tool-images.ts`), only when the model and provider can take images in tool results; audio and other media become placeholders.
  - **Configuration.** Adding or enabling a server is an owner action through `mercury.yaml` or `mercury mcp …`. The agent has no tool for it.
  - **Text resources.** Opt-in `resources.allow`/`deny` URI filters are independent of tool permissions. Two shared schemas list resource metadata and read bounded text through the existing connection. Each list asks; each read asks unless the exact URI is in `resources.autoApprove` or the owner remembered that URI in that source chat. Resource owner prompts bypass channel Allow All. Metadata continuations are bounded, expire and are invalidated on reconnect; resource contents are never cached by Mercury. No URI is opened locally or fetched separately. Resource-only servers work without advertising tools. Templates, subscriptions and binary reads remain out of scope.
- **Spike results** (Windows x64, Node 22.12, Bun 1.3.8):
  - The v2 client connects, lists tools, calls them and receives `tools/list_changed` over stdio. Over Streamable HTTP it uses a caller-supplied `fetch` with static headers. These are covered by `src/capabilities/mcp/sdk-smoke.test.ts` against a dependency-free fixture server.
  - The same client works under Bun and inside a `bun build --compile` binary. In the binary it starts a server both directly and through a `.cmd` shim (how `npx` runs on Windows), and `npx.cmd` resolves under `getDefaultEnvironment()`.
  - The client adds about 0.5 MB to a compiled binary.
  - It brings zod 4 as its own nested dependency; Mercury's zod 3 is untouched.
  - Termux was not tested.
- **Alternatives considered**:
  - `@ai-sdk/mcp` 1.0.x converts tools for us. But it has no `fetch` override for the SSRF guard, doesn't receive notifications, and would have to move to 2.x together with AI SDK 7.
  - `@modelcontextprotocol/sdk` 1.32 has a similar API, but it is on the maintenance branch and depends on server-side packages (express, hono, cors).
  - A per-server `trust: trusted | untrusted` flag adds a second axis that decides whether Allow All applies. The exact-name `autoApprove` list does the same job with one rule and can't silently widen.
  - Treating MCP tools like built-in tools would let Allow All cover third-party code with no prompt.
- **Consequence**: Owners can use the MCP ecosystem without a hand-written capability per integration. Every third-party call is visible in Ask Me mode unless the owner named the tool in `autoApprove`. The cost is a prompt per call for servers the owner hasn't pre-approved, even under Allow All. That is deliberate. Maintenance owned by Mercury:
  - Any new place that filters tools by name (plan mode, members, bots, sub-agents) must decide how it treats the `mcp__` prefix.
  - Text from an MCP server (descriptions, results, errors) is untrusted input and must never be used to make a permission decision.
  - Resource templates/subscriptions, prompts, sampling, OAuth, bot access and the 2026-07-28 protocol (`versionNegotiation: 'auto'`) are follow-ups.
- **Follow-up after the #207 review**:
  - **One approval rule for plugin and MCP tools: trust follows origin.** Allow All, internal-turn grants and a tool's own "read-only" claim apply only to code Mercury vouches for: built-in tools and plugins installed from the catalog with a matching checksum (`verified`). Tools from code the owner brings in from elsewhere (every MCP server, and plugins installed from a path, URL or GitHub) always ask, and skip the prompt only when the owner named them exactly (`tools.autoApprove` for MCP, or a scheduled task's `allow_tools`, which the owner approves when the task is created) or answered **Always** for that tool in that chat. MCP tools and verified plugins already follow this rule; unverified plugins still follow the normal modes until the plugin tool path enforces it.
  - **Owner prompts can't be answered by a channel's own Allow All.** MCP tool calls, shell commands that change MCP setup, and writes to `mercury.yaml`, `permissions.yaml` and `.env` ask with `alwaysAsk`. The web channel, which serves the terminal attached to the background service, the web dashboard and Mercury Cloud, used to answer every prompt itself in an Allow All session; it now shows these.
  - **Mercury Cloud: configuration stays local.** Cloud relays chats to the owner's own Mercury (they arrive through `WebChannel`), so Cloud chats can use MCP tools with the same prompts. Cloud has no command to add, enable or change servers, and `${env:}` secrets never leave the local `.env`. Configuring servers from Cloud would let a remote control start local processes, so it needs its own trust design and issue.
  - **Shared call wrapper: yes, in stages.** The plugin runtime is also an MCP-over-stdio client, and the two keep separate copies of the same steps, which have drifted. The approval preview shows plugin arguments cut to 400 characters without redaction, and MCP arguments redacted, start and end, up to 4,000. Results are capped at 100,000 characters for plugins and 32 KB for MCP, and plugin results aren't redacted. One module will own the approval preview, timeouts, the result cap, redaction, image handling and error text for both. Image handling is already shared (`src/capabilities/tool-images.ts`); the rest follows once those differences are settled.

## ADR-030: Mercury Desktop — a Tauri shell around the one dashboard, over a versioned API

- **Context**: Mercury had one interface outside the terminal: the React dashboard the runtime serves on loopback, behind a cookie login. Users asked for a desktop app (and later phone apps) that can attach to the Mercury on their computer, install one when there is none, and connect to Mercuries elsewhere — a home machine, a server, Termux, Mercury Cloud — side by side. Research covered Hermes Desktop (Electron, separate gateway, connections registry), OpenClaw (native Swift menu-bar app over a gateway), Claude Desktop (Electron plus a hidden VM; 9 processes/1.2 GB idle on Windows reported), the ChatGPT/Codex apps (native Mac app, Electron Codex, merged in 2026), and Tauri 2 versus Electron.
- **Decision**:
  - **Shell.** Tauri 2 (`apps/desktop`): a Rust shell of a few hundred lines around the platform webview, one process plus the runtime. It owns what a tab cannot — window and tray, the OS keychain, finding and starting the runtime on this computer, deep links, updates. Everything the user looks at is the same React dashboard (`ui/`), imported as source through the `@` alias and built with Vite; `resolve.dedupe` keeps one React. Routing is a hash router: a bundled app has no server-side fallback. Phones get native apps later; they share the API, not the UI.
  - **Monorepo.** Desktop under `apps/desktop`, dashboard stays in `ui/`, runtime in `src/`. Release tags per package (`v1.x` runtime, `desktop-v0.x` app, `optimus-v0.x` plugin). The desktop updater polls `https://mercuryagent.sh/desktop/latest.json`, published from `website/static/desktop/` like the plugin catalog, because GitHub's "latest release" can only point at one package.
  - **Contract.** Two numbers: the package version (display) and `API_VERSION` in `/api/health` (compatibility), with `features` flags for additive changes. A client declares the range it understands; outside it, the user is told which side to update and can open the runtime-served dashboard, which always matches. `docs/api-contract.md` is the ledger; no runtime release without a row.
  - **Credentials.** Three kinds, one guard (`src/web/middleware.ts`): the web session (any peer, cookie or Bearer), the attach token (loopback only, per boot — the desktop app attaches to a local runtime with it, zero typing), and device tokens (`mdt_<id>_<secret>`, any peer, long-lived, one per device, hashed at rest in `~/.mercury/devices.json`, constant-time compare, revocable one at a time). `POST /api/auth/token` exchanges the password for one; `mercury devices add|list|revoke` manages them. The app keeps a device token in the OS keychain, never in a file it owns, and never keeps the password.
  - **Cross-origin.** `/api/*` sends CORS headers for the desktop webview origins and `web.corsOrigins`; never a wildcard, never credentials. Event streams from a hosted client are `fetch()`+Bearer with an EventSource-shaped wrapper, because EventSource cannot send a header.
  - **Install from the app.** "Install Mercury here" downloads the matching runtime release from GitHub (binary for this CPU plus `web.tar.gz`), verifies both against `checksums.txt`, installs into `~/.mercury/bin` the way `install.sh` does, then runs `mercury setup --headless`, `mercury service install` and `mercury start`. The runtime is not bundled inside the app: that would add ~90 MB per platform, tie every app release to a runtime release, and duplicate the updater. The one loss is an offline first install.
  - **Local runtime.** The app never supervises the daemon itself; `mercury service` (launchd, systemd user unit, Task Scheduler, Termux boot) already does, and the app reuses it. Closing the window hides to the tray; Quit lives in the tray.
- **Alternatives considered**:
  - Electron: same architecture, but a bundled Chromium per app (≈150 MB download, 300–500 MB idle, several processes). The UI is already a web app with no need for Chromium-only APIs.
  - Loading the runtime-served dashboard URL in the window instead of bundling the UI: always version-matched and no CORS, but no offline first run, native integration only through remote-page IPC, and cookie auth that cannot be shared across connections. Kept as the fallback path when versions disagree.
  - Password login from the app on every launch: no revocation per device, and the password would have to be stored.
  - Exposing `/api/health` to unauthenticated remote peers for discovery: rejected; the runtime stays invisible (404) without a credential, and pairing returns the same contract fields.
- **Consequence**: One UI codebase for the web dashboard and the desktop app; the dashboard must keep working in both homes (same-origin cookie, and Bearer from a shell), so no new `window.location` navigation or raw `EventSource` in `ui/` — use `lib/connection.ts` and `lib/sse.ts`. Every API change is judged against the contract rules. The runtime still binds loopback only; remote access means a tunnel, VPN or reverse proxy, which is a later decision with its own ADR. Follow-ups: bundled runtime as a sidecar (install from the app), signed updater artifacts, notifications with actions, the macOS notch capsule, QR pairing over `mercury://`, and the cockpit redesign in `ui/`.

## ADR-031: Bots take files too — attachments ride the job, not the prompt

- **Context**: ADR-028 gave the chat route files (#225) and the profile an avatar, but a bot could still only be *told* about a photo: `POST /api/bots/:id/message` read `message` and the durable job carried `{trigger, prompt, fromBot, source}`. The runtime could already read attachments (`withAttachments`, 8 MB image / 15 MB PDF, vision-gated), so the gap was purely the queue: a bot turn has no request, and the job is the only thing that survives a restart.
- **Decision**: The job carries **paths**, not bytes — `attachments?: ChannelAttachment[]` on `BotJob` and `DurableBotJob`, stored as a JSON column (`attachments TEXT`, added by an idempotent `ALTER TABLE` like `run_after`), normalized on read. The route validates and writes the bytes with the same helper the chat route uses (`storeInlineAttachments`), then enqueues; files for a job that is refused (`409`) or a message that never arrives are deleted, so `uploads/` cannot accumulate orphans. `idempotencyKeyFor` now includes a hash of each attachment's bytes (not its path, which is a fresh random name per upload): the same caption with two different photos is two jobs, while a retried identical request still dedupes, and the retry's copies of the files are deleted. `runBotTurn` names a caption-less turn `(Attached: names)` — a provider rejects an empty text block — and applies `withAttachments` to the last user message, so a vision model gets image parts and a text-only one gets the existing note.
- **Consequence**: A photo can be handed to a bot exactly like a chat turn, from the phone or a script, and the work survives a restart because the files are on disk and the job references them. Stale paths are harmless: `withAttachments` skips a file that no longer exists rather than failing the turn. Not here: files arriving from *other bots* (bot-to-bot mail carries text), transcription, and any retention sweep for uploads no job references — a disk-hygiene follow-up, not a correctness one.

## ADR-032: Bots 2.0 — every run closes itself, results go to an inbox, waste is capped by rule

- **Context**: Measured on a real install (1,580 runs, Sep 24–Oct 27): 787M tokens for about five owner-facing finished files. 43% of recent runs produced nothing; 19% failed (152M tokens); a lead on a 5-minute cron spent 347M writing records about records. Bots had no prompt caching (~25k tokens of fixed prompt re-sent at full price every step), every bot saw ~50 tools including 15 Spotify controls, a stop and the daily budgets reset on restart, a deny list in `bot.yaml` was silently overridden by a `permissions.yaml` without it, and a result produced while nobody was connected lived in an in-memory thread. The owner couldn't tell what a bot had done, or where its results were.
- **Decision**:
  - **Closing a run**: every run ends with exactly one tool call — `bot_report(summary, complete?)`, `bot_no_update(reason?)` or `bot_report_failure(reason)`. Outcomes gain `quiet` (nothing new: recorded, never announced, not a no-outcome strike, no memory-extraction call) and `failed` (the bot said it couldn't, even though the turn finished). The trace-based verdict stays as the fallback, and the no-outcome nudge asks for one of the three.
  - **Inbox**: `~/.mercury/bots/inbox.jsonl` (+ read marks) keeps `result`, `failed` and `needs-you` entries — the bot's own summary and the files it delivered — until the owner reads them, whether or not a client was connected. `GET /api/bots/inbox`, `POST /api/bots/inbox/read`, and a `bot_inbox` event on `/api/bots/events`. Quiet runs, retries, halts and results addressed to another bot stay in the journal only.
  - **Waste capped by rule, not by the model**: the system prompt is split into a stable prefix sent with Anthropic's cache marker and a per-run part after it; the duplicated tool-name list is gone; Spotify, GitHub and git tools are opt-in by group (`allow: [spotify]`); `dispatch_bot` is never a bot tool; every routine waits at least `bots.routineMinGapMinutes` (default 15) between runs, the owner's own too; a routine that fails 5 runs in a row is switched off until Start (one alert on the first failure, one when it switches off).
  - **Durable controls**: a stop survives a restart (`bots/stopped.json`) and stopped bots' routines aren't queued; today's per-bot and fleet spend is rebuilt from the journals at boot; a routine's last run time is kept in its routine state, so the gap survives a restart.
  - **Permissions**: the roster reports each bot's tier (or `custom`), so a bot on Full access is visible as such. (`permissions.yaml` stays the single source: the deny list on every loaded `bot.yaml` is the materialized default, not an owner choice.)
  - **Deliveries**: text without an extension becomes `.md`; the same content delivered again is the existing file, not a numbered copy.
- **Consequence**: An unattended run either tells the owner something worth reading, says nothing, or says it failed — and the owner finds all of it in one place. Unchanged: retries still rerun a whole turn, missed cron ticks are still skipped, and bots still fail closed on approvals (asking the owner mid-run is the next step).

## ADR-033: Research is one visible run — progress, failures with reasons, a report even when it's cut short

- **Context**: Research mode was a system-prompt suffix plus 3× steps and a 4× stall timeout. On the desktop it was close to invisible: `/research <topic>` and "Full research" confirmed only through `heartbeat`, which the app drops, so the owner saw "Thinking" for up to 16 minutes. `fetch_url` failures (`HTTP 403 …`, `… timed out`) are text, not errors, so every screen showed them as green checks. The stall retry was sent as `text_done`, which ended the turn on screen while the retry ran. The heartbeat showed `/75` when the budget was 225. Running out of steps, every provider failing, or an empty answer gave a generic pause or "(no text response)" and threw the gathered work away. Research stayed on, globally, for every later message in every chat, and only Cloud saved a report. Surveying ChatGPT, Gemini, Perplexity and Claude: the common pattern is plan → live progress (activity + sources) → a report viewer, and none of them handles failure well (generic errors, quota spent, no partial result).
- **Decision**:
  - **One run, one chat**: `/research on|plan` and the "Full research" choice switch research on for the next message *in that chat*; that message is the run; when the run ends (however it ends) research is off. `ResearchRun` (`src/core/research-run.ts`) watches it from outside the model: each search (query, results, why it found nothing), each page (read / failed + a plain reason: blocked or behind a login, not found, rate-limited, site error, timed out, no readable text), and a bounded excerpt of each page read (4 KB each, 80 KB total).
  - **Events**: `research` (the snapshot: phase, plan questions, steps/budget, counts, sources, searches, outcome, the saved report), `research_plan` / `research_plan_resolved` (an editable plan waiting for Start; nobody answering in 10 minutes starts it as proposed), and `notice` (a line about the running turn that isn't its answer: the stall retry). `step_done` now carries `failed` and `reason`, decided on the runtime. `GET /api/chat/threads/:id/research`, `POST …/research/finish` ("write the report now"), `POST …/research/off`, `POST /api/chat/research/plan/:id`.
  - **Reports**: a finished run gets "Coverage & gaps" only when something failed; the article (from its first `# ` heading, or the markdown file the model wrote instead of replying with it) is saved to `~/.mercury/research/<date>-<slug>.md` with every source consulted, kept as an artifact of the thread, and the run's snapshot goes on the answer's metadata so the report card survives a reload.
  - **Cut short is still a report**: "write the report now", the step budget, every provider failing, and an empty answer all write the report from the page excerpts (default model, then the others), with "Coverage & gaps": why it stopped, plan questions not marked done, sources that failed and why, searches that found nothing. Stop (plain) ends the run as `stopped`. `/research continue` and `/research retry` start a new run in the same chat that builds on the last one.
  - **Tool results pair by call id**: parallel calls' results don't always come back in call order; pairing by position showed a search's results on a `fetch_url` row. `resultFor()` matches `toolCallId`, and every step handler uses it.
  - **Desktop**: a research bar above the composer (on for the next message, or the live phase · questions done · read · failed · searches · time · step N/225, with Details and "Write report now"); Details is Sources (read / cited / failed + reason, filterable) and Activity (questions, searches); the plan card to edit and Start; a report card under the answer (Open report, Copy, Sources & activity, Continue research / Go deeper, Retry N failed); a Research toggle in the composer (normal, deep research, plan first); a research notification ("Research ready: … · 41 sources read · 23 cited") instead of the plain "Done".
- **Consequence**: The owner can see what research is doing, why sources failed, and always gets what was gathered. Not here: steering a run mid-way with new instructions (a follow-up waits in the queue), resuming a run after a restart (runs live in memory; the report file and the thread's metadata persist).
  - **Export and site icons (follow-up)**: any Markdown or text artifact can be saved as a PDF or a Word document (`GET /api/artifacts/:id/file?as=pdf|docx`, `POST …/export { dest, as }`; flag `artifacts.convert`), from the report card's Export menu and the artifact viewer's "Export as". Both are written by the runtime with no library or browser (`src/artifacts/convert/`: Markdown → blocks via `marked`, a small zip writer for the `.docx`, a PDF writer on the PDF core fonts with real glyph widths, page numbers and clickable links). The PDF's core fonts cover Western European text (other scripts show as "?"; the Word file keeps every character). Site icons in the source list come from `GET /api/chat/favicon?domain=` (flag `chat.favicon`): the runtime fetches the site's `/favicon.ico` through the SSRF guard, then DuckDuckGo's icon service, keeps only real images (≤ 100 KB), and caches them in `~/.mercury/cache/favicons` (30 days; "no icon" 7 days). The app still loads nothing from third parties.

## ADR-034: What Mercury makes goes in ~/mercury-artifacts, one folder per chat

- **Context**: The daemon runs from the home folder (so it doesn't write into a repo), and a chat's tools resolve paths against that folder, so every file a chat made without a full path landed loose in `~` (`how-to-programming-research.md`, `open-source-articles-….txt`). Models also wrote absolute home paths, because the prompt said the working directory was `~`. The artifact store's copies under `~/.mercury/artifacts` are for the apps, not for browsing, and research reports went to the hidden `~/.mercury/research`.
- **Decision**: One visible output folder, `~/mercury-artifacts` (the owner's choice of name; `artifacts.outputDir` changes it, `~` paths allowed): `Research/` for reports, and `Chats/<date> <chat title or its first words>/` for each chat that makes something. A normal chat turn whose working directory would be the home folder works in its chat's folder instead (tools, `run_command`, and the prompt's "Working directory", plus one line telling the model to keep files there unless the owner names another place). Not changed: Code sessions and workspaces (their project folder), a terminal opened inside a project (its folder), bots (their own folders), internal turns, and any path the owner gives. A chat's folder is named once and recorded in `~/.mercury/artifacts/chat-folders.json`, so a title generated later never moves files; same-name chats get "(2)". The folder is created when the turn starts and removed when it ends if nothing was saved (a lone `.DS_Store` counts as empty), so there are no empty folders. `GET /api/artifacts/folder` reports the folder and files Mercury made that sit loose in the home folder; `POST /api/artifacts/folder/tidy` (this computer only) moves those into their chats' folders and updates the artifact records, so Open and Show in Finder still work. It moves only files in the artifact store, never anything else in the home folder. The desktop Artifacts view shows where files are saved, has Open folder, and offers the move once.
- **Consequence**: The home folder stays clean, and what Mercury made is grouped the way the owner remembers it, by conversation. A relative path in a normal chat ("read notes.md") now means the chat's folder, not `~`; full paths and `~/…` are unaffected. Not here: moving files written before the artifact store existed (Mercury can't know it made them), and per-bot output under the same folder (bots keep `~/.mercury/bots/<id>`).

## ADR-035: Remote access the owner controls — this computer is the only "local", new devices and sensitive remote actions need the owner

- **Context**: Mercury binds `127.0.0.1`, so remote access always goes through a same-host tunnel or proxy, and those connect from 127.0.0.1. Every "this machine only" gate trusted the socket address, so through a tunnel any request was local: plugin install (code execution), restart, export-anywhere, and the attach token was honoured. Any device token or session also had `/api/terminal/exec` (a shell with no approval), a workspace root settable to `/` (read and write any file, including planting a token in `devices.json`), Allow All and the permissions manifest, full-tier bots, skill installs from any URL, channel admin and token changes, Cloud sign-in, and a provider "check" that sent the saved key to any base URL. Pairing needed only the password, with no approval or notice; tokens never expired; revoking left open streams running; any device could revoke all others; a password change revoked nothing. The browser sign-in had no attempt limit and ran bcrypt synchronously. There was no CSRF or Host check, no audit trail, and the setup wizard claimed a default password (`Mercury@123`) it never set.
- **Decision**:
  - **Origin** (`security/request-origin.ts`): local means a loopback socket **and** no proxy/tunnel header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `CF-Connecting-IP`, `Tailscale-*`…) **and** a localhost Host. The client address is the proxy's right-most `X-Forwarded-For` entry (or `CF-Connecting-IP`…), or a direct peer's socket. "This computer" for an action means the attach token (Mercury Desktop / the CLI here; never honoured through a tunnel) or a browser session from a local origin. A direct request naming another host is refused (421, DNS rebinding) unless it's in `web.allowedHosts`.
  - **Remote settings** (`~/.mercury/remote.json`, read live): `enabled` (default on, so existing setups keep working), `allowIps` (addresses/CIDR ranges; with a list set, a client whose address the tunnel hid is refused, fail closed), `allowShell` (default off), `maxDevices` (10), `idleDays` (30; devices from before this change start their clock at upgrade).
  - **Owner approvals** (`security/owner-approvals.ts`): a question with a 5-character code, answered once by the owner, never by the device that asked; unanswered in 10 minutes = no. Delivered to every connected messaging channel ("approve K7Q2M" / "deny K7Q2M", accepted only from an admin of that chat), to the CLI here, and to Mercury Desktop on this computer (an `owner_approval` event sent only to activity streams opened from this computer; Approve/Deny calls `/api/security/approvals/:id`, this-computer only).
  - **Pairing**: `POST /api/auth/token` from this computer issues a token at once; from anywhere else it returns 202 `{ pairingId, pollToken, code, where }` and the client polls `POST /api/auth/token/pending` (long poll) until approved (the token, once), denied or expired.
  - **Sensitive remote actions** (`web/owner-gate.ts`) return 428 `{ approvalId, code, where }`; once allowed, the same device repeats the call with `X-Mercury-Approval` (one use, that device, that action). Gated: terminal exec (and off entirely unless `allowShell`), workspace root, Allow All on, the permissions manifest, operator/full bot tiers, raw bot permissions, bot imports, skills from a URL, plugins, channel settings/tokens, letting someone in or promoting on a channel, Signal linking, Cloud sign-in, a provider base URL change without a new key, restart, password and username changes, revoking another device, board working folders. Mercury Cloud's `permission.mode allow-all` and `skill.install` ask the owner the same way.
  - **Lifecycle**: devices record last address and app and known addresses (a new one tells the owner); expired devices get 401 `{ expired }`; revoke and logout close the principal's open SSE streams (`security/live-streams.ts`); a password change signs other browsers out and can revoke all devices; the device limit is enforced before the owner is asked.
  - **Hardening**: file endpoints follow symlinks and refuse Mercury's credentials always and keys/shell start-up files for remote callers; Mercury's own file and shell tools can't touch its login files; sign-in is limited per client on both endpoints (this computer never locked out), bcrypt is async with no username timing signal; sessions are stored hashed and cookies are `Secure` over https; cookie-authenticated changes need a same-origin Origin; nosniff/Referrer-Policy everywhere and `frame-ancestors 'none'` on pages; 64 KB body limit on sign-in; generic 500s; the provider check never sends the saved key to a different base URL; Discord and Slack approval buttons check who clicked.
  - **Owner tools**: `/server` (terminal chat; also Mercury Desktop and attached terminals on this computer), `mercury server` (through the running Mercury when it's up, directly otherwise), `mercury doctor --security` and a one-line summary on every doctor run, the security log `~/.mercury/security/audit.jsonl`, and `/api/security/*`. Feature flag `security.remote`.
- **Consequence**: Through a tunnel, a remote device can do what the owner does in chat (subject to the permission mode), but it can't escalate, persist past revocation, or read secrets without the owner saying yes on a device they hold. Pairing a new device takes one tap. Known limits: a proxy that adds no forwarding header and rewrites Host to localhost looks local (the attach token still guards the most sensitive operations, and the docs/security check say to configure forwarding headers); an IP allow-list needs a tunnel that passes the client address; Ask Me prompts are answered by whoever is using the session, so a paired device is trusted like the owner while paired. Follow-ups: a Security section in Mercury Desktop's settings, QR pairing, per-device scopes (read-only devices), and the full remote-access docs.
- **Amendment (2026-11-22): device tokens only, unless the owner says otherwise.** Password sign-in from other devices is off by default (`remote.json` `passwordSignIn: false`). While it's off, `POST /api/auth/token` and the browser `POST /api/auth/login` refuse any caller that isn't this computer with 403 (`code: password_sign_in_off`) and a message saying how to make a token, before the password is even checked (no guessing, no lockout counting). Devices connect with a token made on this computer (`/server token <name>`, `mercury devices add`, `POST /api/security/devices`). The owner turns password sign-in back on with `/server password on` (or the `/server` menu, or `PUT /api/security/remote { passwordSignIn: true }`); it then works as before, with each new device approved. On this computer the password still works. Devices and browser sessions already signed in keep working. The apps lead with "Connect with a device token"; password sign-in is the second choice.

## ADR-036: One signed update manifest; updates that never leave you broken and never nag

- **Context**: Before launch, Mercury needs to update itself and Mercury Desktop the way users expect from Chrome or VS Code, and sometimes must insist (a security fix). The old `mercury upgrade` removed the npm package before installing the new one, kept no backup, didn't restart and didn't check the result; the desktop updater was configured but never used; the server's update check was CLI-only and disagreed with `upgrade` about where "latest" comes from; nothing could tell people something after a release.
- **Decision**:
  - **One manifest** (`website/static/updates/manifest.json` + `.sig`, served at `mercuryagent.sh/updates/`, mirrored on GitHub raw): latest server (stable/dev) and desktop versions with notes, a `minimum` per app (`security` | `required`, with the reason people read), and `messages` (id, level, apps, version range, dates, link, dismissible). Signed with minisign using the desktop updater key, so one key covers both; verified by the runtime (Node, `src/updates/minisign.ts`) and the desktop (Rust, `minisign-verify`). Unverified, or older than one already seen (anti-replay `issuedAt`), means ignored. Offline or blocked means fail open, never blocked. Edited only with `scripts/update-manifest.mjs`, which refuses a required version nobody can install yet.
  - **Server updates** (`src/updates/`, `GET/POST /api/updates…`): wait for running work (10 min, or "now"), download resumably with checksums, back up the binary/web assets and Mercury's top-level settings, then a detached worker stops Mercury, installs, starts it and checks `/api/health` reports the new version within 90 s; otherwise it restores the old version and settings and starts that. npm installs never remove the old package first. A version whose files aren't published yet is "not available yet", not a failure. Three real failures at one version stop all automatic offers for it. A remote device starting a server update needs the owner (ADR-035). `mercury upgrade` uses the same engine in the terminal.
  - **Desktop**: Tauri updater for discovery, our own resumable download (Range/If-Range, retries, stall detection) with the package verified before it counts as ready; install on "Restart to update" or on quit. A Chrome-style top-right button whose colour rises with age (red at once for security), a panel with notes before you update and progress for the app and every connected server, "Later" for 24 h. A force-update screen for a verified minimum that only a ticked risk checklist gets past, until the next launch or 24 h, while the button stays red. "What's new" toasts after any update, once per version. Manifest messages as one toast (info) or a banner (warning/critical).
  - **Releases**: `.github/workflows/desktop-release.yml` (manual) builds signed bundles and `latest.json` into a draft; `scripts/promote-desktop-release.mjs` copies `latest.json` to the website and records the release in the manifest. `scripts/publish.sh` reminds to record server releases.
- **Consequence**: An update either finishes or puts you back where you were; nothing pops up uninvited except a verified required update; one key (`~/.tauri/mercury-updates.key` + password, also needed as GitHub secrets) controls what every install trusts, so losing it means desktop updates stop and must be replaced by a manual reinstall.

## ADR-037: Chats run at the same time — one lane per chat, one governor for memory

- **Context**: The main agent answered one message at a time across every chat and channel. A long research run or coding task in one chat left every other chat (terminal, Telegram, the desktop app, scheduled work) waiting, often for minutes. All turn state lived on the single `Agent` instance: the running message, its abort controller, progress and step narrative, the work-ledger key, the lifecycle, the programming mode, and, in the capability registry, the working directory, the tools switch and the permission identity. Two turns at once would overwrite each other. A heap guard ran per turn against that turn's own baseline, which is meaningless with several turns sharing one heap.
- **Decision**:
  - **Async concurrency in one process, not threads.** A turn spends almost all its time waiting on a provider stream. Worker threads would each load the whole runtime and its own heap without making a turn faster, which is the wrong trade on Termux and small VMs. Other agent runtimes do the same: OpenClaw runs one lane per session with a global concurrency cap.
  - **Lanes.** Every message gets a lane key: its canonical session when it names one, otherwise channel plus conversation. The terminal is one lane, and each scheduled task is its own. One turn runs per lane, in order. Different lanes run together. The waiting line stays first-come, first-served, with the existing voice-call priority and "do mine first". A message waits only for its own lane or for a free slot. Two lanes that reach the same stored conversation take it one at a time (`lockSession`), so its history never interleaves.
  - **Per-turn state.** Each turn has a `TurnState` carried by `AsyncLocalStorage` through everything it awaits, including AI SDK callbacks, tool executions and timers. The agent's old fields (`currentMessage`, `currentAbort`, `currentActivity`, …) became accessors for the calling turn's state, so the 2,000-line turn handler stays unchanged. Outside a turn they are empty. Code that acts on a chat from outside (fast-path commands, the web/cloud stop, research finish, `/bg current`) looks up that chat's turn explicitly.
  - **Scoped capabilities.** `ScopedValue` (`src/utils/turn-scope.ts`) gives a turn its own working directory, tools switch and "model sees images" switch. A turn starts in its chat's last directory, and the terminal's `cd` still carries over to the terminal. Permissions get a turn overlay (`PermissionManager.withTurn`): channel, session, sender role, skill elevation, the internal turn's allow-all grant and scheduled plugin grants belong to the turn, while the owner's Allow All and approved scopes stay shared and live, as before. Sub-agents keep their own derived contexts (ADR-016). A desktop Code session gets its own `ProgrammingMode` instance instead of swapping the global one. Research runs are tracked per chat.
  - **One governor.** `TurnGovernor` sets the limit: heap headroom divided by a 192 MB per-turn budget, capped at 4, 3 under 8 GB of RAM, 2 on Termux or under 4 GB. `concurrency.maxTurns` / `MERCURY_MAX_CONCURRENT_TURNS` overrides it (1–16). It admits a turn only while the heap leaves that turn its budget (and, on Linux/Android, while the OS still has memory available), and always admits one when nothing runs. A single process-wide timer replaces the per-turn guard. The stop line is the old single-task line with one turn running and widens by one budget per extra turn. Past it, the newest turn is stopped, one per 5 s cooldown, after each turn has first compacted its own conversation. Past the exit line the process exits with a crash flag, so the work ledger recovers every interrupted chat.
  - **Stopping.** `/stop`, Esc, the desktop Stop button and a cloud `task.stop` stop that chat's turn and the sub-agents it started. With nothing else running, `/stop` is the full stop it was (locks released, task board cleared). `/halt` stops everything.
- **Consequence**: Chats no longer block each other, up to the limit. What stays shared is deliberate: the owner's Allow All, approved scopes, token budget, provider fallback state and permission-answer evidence for learning. The terminal's live feed shows the terminal's own turn and mirrors another chat's only while the terminal is idle. A `/workspace` or `cd` from a remote chat now moves only that chat, not the terminal. Recovered interrupted work resumes concurrently after a restart, still one turn per chat.

## ADR-038: A stop is final — sticky cancellation, nothing retries, the whole command dies

- **Context**: Owners reported that Stop "doesn't stop — it resumes again", most often in the middle of multi-step work. Five separate paths let stopped work come back:
  1. When an attempt aborted after a tool had run, the turn scheduled a durable continuation. `WorkLedger.markRetry` turned the cancelled entry back to `queued`, and a timer re-ran it seconds later.
  2. A stop that arrived while the stall watchdog had already aborted the attempt was dropped, because the controller was already aborted. The stall branch then cleared the reason and retried with a fresh controller.
  3. A stop during a continuation or verification round delivered the earlier answer as if it were complete.
  4. Messages the chat had waiting started right after the stop.
  5. Only the shell of a command was killed, so `npm run build` and similar kept running. The SIGKILL escalation was cleared before it could ever fire.

  On top of these, a halted sub-agent could still step-budget auto-resume.
- **Decision**:
  - **Sticky cancellation.** An owner stop (`stopped`, `halted`, `backgrounded`) sets `TurnState.cancelled` once and nothing clears it. The turn's abort reason always reads as that stop, internal handlers (stall, time limit, memory) can't overwrite it, and any abort controller made after it is created already aborted. It is recorded even when the controller was already aborted.
  - **Nothing retries stopped work.** `scheduleDurableRetry` is a no-op for a cancelled turn or entry, and a cancelled ledger entry is terminal for retry, pause and failure. A queued item whose entry is cancelled never runs. However the attempt ended, a stopped turn delivers the stop note: never a continuation notice, a failure report or an earlier answer.
  - **The chat's line is cleared.** `/stop` (and the Stop button) also drops that chat's waiting messages and cancels their entries, as OpenClaw's `/stop` does. "Do mine first" passes `keepQueued`. `/halt` empties the whole line.
  - **Whole process trees.** On POSIX each command runs in its own process group (`detached`) and is signalled as a group: SIGTERM, then SIGKILL after 5 s to whatever ignored it. On Windows the tree is ended with `taskkill /T /F`. Groups still alive when Mercury exits get SIGTERM.
  - **Final sub-agent halts.** Halted ids are remembered: no step-budget auto-resume, no start from the wait queue.
  - Research "write the report now" stays a non-cancelling abort: that turn goes on to write the report.
- **Consequence**: Stop means stopped. "Continue" or sending the request again is the only way back. A command that needs the terminal's `/dev/tty` (an interactive password prompt) no longer gets it, since commands run in their own session. They never could answer through Mercury anyway.

## ADR-039: Lean, cache-stable requests; skills are suggested, never a gate

- **Context**: Captured requests (Claude and DeepSeek, 2026-11-09) showed:
  - One Claude voice task used 4.36M input tokens in under four minutes ($8.77).
  - A new turn reused only about 900 tokens of cached prefix.
  - Every voice question was told "[Routing] User clarified: use the `web-search` skill", which nobody had said.
  - Users waited minutes at "Starting" before the first model call.

  The causes:
  1. **Screenshots as text.** On chat-completions providers, screenshots in tool results were sent as base64 text. This is fixed separately by sending images only where the API carries them (`a8f0a481`).
  2. **Cache-breaking prompt.** Values that change between turns sat right after the identity in the "stable" system prompt: the owner brief, bot states, clock, working directory and memory count.
  3. **No conversation caching.** For Anthropic, nothing past the system prompt was cached, so each step paid again for the whole conversation, old screenshots included.
  4. **A blocking skill picker.** It ran before the first model call, routed on Mercury's own voice wrapper ("…web_search for anything current…"), auto-answered itself on voice and after 2 minutes on the desktop, and ran skill batches as sub-agents up front.
  5. **Substring matching.** Intent matching matched inside words ("hi" in "this").
  6. **No first-response timeout.** A provider that accepted the request and sent nothing held the turn for minutes.
  7. **Unrelated tool schemas** (draw.io) on every request.
- **Decision**:
  - **System prompt in two parts.** `stable` holds identity, skills, rules, mode and GitHub, and carries the cache marker. `dynamic` holds the owner brief, bot roster, research run, environment and memory count, and goes first in the per-turn system block. The stable part is byte-identical across turns, so every provider's prefix cache holds.
  - **A payload policy on every step** (`prepareStep`, which never changes the stored conversation):
    - Only the newest 2 screenshots are kept; older ones become a note.
    - No tool result goes over 200K characters (head and tail kept).
    - On Anthropic, the newest two messages carry cache breakpoints. With the system prompt's marker that's 3 of the 4 allowed, and each step reads the previous step from cache.
  - **Skills are suggested, never forced.** `#skill-name` remains the user's explicit pick. Otherwise the router may list up to 3 matching skills in the per-turn context, and the model decides. There's no picker, no "User clarified", and no sub-agent batches before the model. Routing reads the owner's words (`metadata.routingText`, or the message minus a leading `[…]` channel note), and intents match on whole words. The hard-coded "MUST invoke web-search / tweet-notifier" lines and the duplicated tweet section are gone; the built-in `web_search` tool is named for current information.
  - **First-response window.** With no chunk of any kind within 150 s (`MERCURY_FIRST_RESPONSE_TIMEOUT_MS`, 0 = off), the attempt is treated as stalled and the next provider in the chain takes over.
  - **draw.io tools** join Spotify as a niche group, sent only when the turn is about diagrams.
- **Consequence**: A new turn's request is mostly cache reads on every provider, a multi-step Anthropic turn is billed close to linearly instead of quadratically, and nothing waits on a picker before the model runs. On a model that ignores suggestions, a skill that the old forced routing would have run now has to be picked by the model. Hidden-reasoning models that think for over 150 s before their first token fall back to the next provider unless the window is raised.

## ADR-040: Generic built-in skills; skills are chosen by the model or the user, never by a fuzzy matcher

- **Context**:
  - **Three defaults were reseeded on every start.** A deleted copy came back:
    - `web-search`
    - `tweet-notifier`: one owner's tweet-approval workflow, naming "Optimus Prime" as the founder and Telegram supporters. Wrong for everyone else.
    - `screenshot`: assumed Playwright and Chromium were "installed globally on this system", and its `allowed-tools` (`run_command`, `create_file`, `write_file`, `send_file`, …) made shell commands and file writes prompt-free for the turn through `elevateForSkill`.
  - **The intent router scored messages fuzzily.** It counted single shared keywords, word-pair similarity and words from skill descriptions. After ADR-039 its only use was a suggestion in the per-turn context, which duplicated the skill list the model already reads in the system prompt.
- **Decision**:
  - **Built-in skills are generic procedures only.** Alongside `web-search`, there are five more: `computer-health` (read-only diagnostics per OS), `tidy-files` (plan → yes → move to `_to-delete`, never delete), `data-analysis` (compute with code, check totals), `long-documents` (read in sections, cite pages or lines) and `documents` (pandoc or a script, verify the file opens). To qualify, a default uses only tools Mercury has, lists no `allowed-tools` that could make actions prompt-free, works on macOS, Linux, Windows and Termux, and doesn't duplicate a built-in mode. Each default is installed once (`.seeded-defaults.json`): an edit is kept and a deletion is respected.
  - **The old defaults are retired.** `tweet-notifier` and `screenshot` are no longer seeded. A user copy whose SHA-256 matches a version Mercury ever seeded (`RETIRED_SEEDS`, taken from git history) was never edited, and moves to `_retired-<name>`, which isn't loaded and isn't deleted. An edited copy is the owner's skill and stays.
  - **No automatic skill routing.** `#skill-name` is the user's explicit pick. Otherwise the model chooses from the skill list and descriptions in the system prompt. The pre-model batch executor is gone from the agent.
  - **The router keeps exact matching only:** whole-phrase intents and whole-word tags. The keyword-overlap, word-pair and description layers are removed.
- **Consequence**:
  - Fresh installs carry six general-purpose skills, and nothing reinstalls a skill the owner removed.
  - No default skill can make shell commands prompt-free.
  - A skill gets used when its description fits or when the user names it. Skill authors should write descriptions that say plainly when to use the skill.

## ADR-041: A turn is shown as it happens: live tool events, readable thinking, effort per model

- **Context**:
  - **Activity was drawn above the answer.** Mercury Desktop rendered a running turn as its thought process (thinking and tool steps), then the streamed text. With the view pinned to the bottom, the activity scrolled off the top as the answer grew.
  - **Tool events arrived late.** The web channel sent `step_start` and `step_done` back to back from `onStepFinish`, after the step and all its tools had finished. A long command showed nothing, and every duration was about 0s. The real-time `experimental_onToolCallStart`/`Finish` hooks fed only the terminal.
  - **The status flickered.** The progress path re-sent a typing signal every ~4s for Telegram. On web this was a `thinking` event, and the desktop treated it as "set state to Thinking". A `markProgress()` after the reply could start a phantom turn.
  - **Progress notes ended the turn on screen.** Mid-turn notes went through `channel.send`, which on web is `text_done`: "Checking my work…", "picking up where I left off", "getting started on the real build", Autopilot notes and the reasoning-loop warning.
  - **Reasoning never reached the screen:**
    - Claude 5-era models think by default but return empty thinking blocks unless the request sets `display: "summarized"`, and Mercury sent no thinking options at all.
    - The AI SDK's OpenAI chat parser ignores the non-standard `reasoning_content` / `reasoning` field used by Ollama, LM Studio, vLLM and LiteLLM.
    - ChatGPT requests asked for no summary.
    - Continuation and guard rounds dropped reasoning entirely.
  - **The effort control was incomplete.** Per-model reasoning levels existed in the API (`model-prefs.ts`) but only for ChatGPT, OpenAI reasoning models and Ollama. The desktop never showed them, and there was no terminal command.
  - **Prior art agrees.** ChatGPT, Claude, Cursor, Codex, Copilot, Zed and Perplexity show activity inline and in time order inside the current reply. Thinking is open while it streams and collapsed after ("Thought for Ns"). Tool rows carry status and duration. There is never a bare spinner: a step and a timer are always shown. Effort is a pill beside the model picker, hidden where unsupported.
- **Decision**:
  - **Tool events are live and paired.**
    - `pushLiveToolEvent` sends `step_start`/`step_done` to the web channel when each tool starts and ends, in every round (main, continuation, guard, fallback).
    - Events carry the tool call `id`, a readable `title` (from `formatToolStep`) and the SDK's `durationMs`.
    - The `onStepFinish` web branch is removed.
    - `pushLiveActivity` phases go to web as a `phase` event.
  - **Mid-turn notes are `progress` events on web** (`sendProgressNote`). Other channels still get a message.
  - **Thinking events cannot regress state.** The desktop treats `thinking` as "a turn is alive": it starts a turn only when none is showing, never downgrades Working/Answering, and ignores one within 2.5s of a reply. The runtime no longer refreshes typing after delivering the reply.
  - **One reasoning sink.** `reasoningSink()` feeds the terminal preview, the web `reasoning` event and the turn trace from every streaming round. `stepAwareTextStream` closes a thinking block at each step boundary and tool call, so interleaved thinking shows as separate blocks.
  - **Reasoning on the wire** (`providers/reasoning-wire.ts`):
    - **Anthropic** goes through a per-call middleware.
      - Models that think by default (Opus/Sonnet/Haiku 5+, Fable, Mythos) always get `thinking: {type: "adaptive", display: "summarized"}`. Display changes visibility only; the thinking happens and is billed either way.
      - Opt-in models (Opus/Sonnet 4.6, Opus 4.7/4.8) get adaptive thinking only when the owner picks an effort. Auto leaves their requests unchanged, so no new thinking blocks appear in their tool loops.
      - The effort goes to `output_config.effort`, limited to the levels the model accepts: 4.6 has no `xhigh`, and pre-4.6 models get nothing.
    - **Chat Completions** responses (streamed and not) have `reasoning_content`/`reasoning` folded into `<think>` tags by a fetch wrapper. `extractReasoningMiddleware` turns them back into reasoning parts, which also handles models that write `<think>` themselves.
    - **ChatGPT (Codex backend)** requests ask for `reasoning.summary: "auto"`.
    - **The OpenAI API is deliberately not changed.** Its summaries need a verified organization, and an unverified one would answer 400.
  - **The trace is kept.** `TurnTrace` (per turn, bounded to 150 items and 24k characters of thinking) records thinking blocks and tool calls with durations. It is saved as the reply's `metadata.trace` and returned by the threads API. The desktop drops the separate "Used N tools" entry when the reply carries the same calls.
  - **The desktop draws a timeline** (`app/trace.ts`, `TurnTimeline.tsx`): thinking, tool groups, streamed text and notes in order, newest at the bottom. A status line shows the current activity and the turn's elapsed time. It warns after 20s and again after 120s with no event while no tool is running. A finished reply folds it into "Thought for…" / "Worked for… · N steps". The jump pill says "New activity" while a turn runs.
  - **Effort is per model**, as before, with levels extended to `xhigh` and `max`. It is shown as a composer pill beside the model picker only when the current model has levels, and set in chat with `/effort [level]`. A per-chat effort was rejected for now: on Anthropic a top-level effort change invalidates the message cache, and a per-model setting keeps it stable.
- **Consequences**:
  - Long tool calls are visible while they run, with true durations. A silent model reads as "waiting on the model", not as a frozen screen.
  - Claude 5 users see thinking summaries at no extra token cost.
  - Choosing an effort on Claude 4.6–4.8 turns on thinking, and with it thinking-block handling in tool loops. This happens only when chosen.
  - Older desktops still work: `step_start`/`step_done` keep their fields, and `progress`/`phase` are ignored. Older runtimes still work with the new desktop, which matches steps by tool name when no id is sent.
  - The web dashboard shows `progress` notes as messages and offers the new levels.
- **Amendment (issue #188): effort per chat, detected per server.**
  - **Two layers.** The model's saved level (`model-prefs.json`) is the global default. A chat can override it (`chat-effort.json`, keyed by the turn's lane: a desktop thread id, `cli`, or a channel conversation; at most 1000).
    - Each turn claims its chat in a turn-scoped value (`claimEffortChat`), so every request it makes reads that chat's override through `effortFor()`, with no plumbing through call sites. That covers Anthropic middleware, the OpenAI-style fetch hook and ChatGPT.
    - A chat's "auto" sends nothing even when the model has a default.
    - A chat pick the current model can't take falls back to the model's default and is reported (`chatUnsupported`).
    - `/effort <level>`, `/effort default` and `/effort global <level>`. `/status` shows the effective level and its source.
    - `POST /api/chat/effort` and `GET /api/chat/models?sessionId=` (`current.effort`). The desktop picker sets the chat; a pick made before a new chat exists is applied when its thread is created.
  - **Levels for OpenAI-compatible servers are learned, in order of trust** (`reasoning-caps.ts`, `reasoning-discovery.ts`):
    1. **A 400 to an effort.** The fetch hook resends the request without the effort and records the model as taking none, for 7 days. A later discovery can't overrule it.
    2. **What the server says**, cached for a day:
       - Ollama `/api/show` capabilities. gpt-oss gets low/medium/high; other thinking models get off/high. Non-thinking models get none, which stops the "does not support thinking" errors the old fixed list could cause.
       - LiteLLM `/model/info` `supports_reasoning`.
       - OpenRouter `supported_parameters`. Its effort is sent as `reasoning: {effort}`.
    3. **Known reasoning families by name**: o-series, GPT-5, gpt-oss, Gemini 2.5+, Claude 4.6+ and Grok 3 mini.

    Discovery runs when a screen lists models (the current model, bounded at 2.5s) and on `/effort`.
  - **Rejected:**
    - A probe request on every startup (cost, and side effects on metered gateways).
    - Treating every OpenAI-compatible model as effort-capable (a wrong guess would cost a 400 on the first request of every chat).

## ADR-042: Media generation is a tool the chat model calls, with models discovered per provider (phase 1: images)

- **Context**:
  - **Mercury could not make an image.** Asked for one, the chat model's only option was `create_file`, so it wrote an SVG. The artifact classifier then filed the SVG as an "image".
  - **The pieces existed but were unused.** Text-to-speech existed only for read-aloud. The AI SDK's image, speech and video functions were installed and unused. Provider model listings already saw image and video models, and filtered them out.
  - **Prior art:**
    - Open WebUI, LibreChat, Hermes and OpenClaw expose generation as tools the chat model calls, with a default model per modality. Image models never enter the chat-model picker.
    - ChatGPT and Gemini use the same pattern, with a composer entry point as an intent hint.
    - OpenClaw resolves models in this order: per-call → primary → fallbacks → auto-detected from configured auth.
  - **Model ids churn.** In 2026 alone, OpenAI's Sora API, Imagen and the Gemini API's Veo preview were retired. Ids cannot be hard-coded.
- **Decision** (phase 1: images; speech and video follow the same shape):
  - **One tool, `generate_image`.** It takes a prompt, aspect (square/landscape/portrait), quality, count (≤4) and `reference_images` (paths, for edits), plus an optional explicit model.
    - It is registered whenever filesystem tools are.
    - With no model available it returns a clear "no image model is set up" error, so the model reports the problem instead of drawing code.
    - A system-prompt line routes picture requests to it, and keeps SVG for SVG, diagrams and charts.
  - **Discovery** (`media/catalog.ts`) lists image models per configured provider, cached for a day; a provider that can't be reached keeps its last answer:
    - OpenRouter: `?output_modalities=image`, generated through chat with `modalities: ["image","text"]`.
    - LiteLLM: `mode: image_generation`.
    - Any `/models`: `output_modalities` ∋ image, `type` ∋ image-generation, or a known image-model name.
    - Ollama: `/api/tags` names.

    Dated snapshots are hidden when the plain id exists.
  - **Two wire formats** (`media/image.ts`) cover every provider Mercury has:
    - **OpenAI Images API:** `/images/generations`, and `/images/edits` as multipart. Results come back as `b64_json` or a URL.
    - **OpenRouter chat:** images come back as data URLs in `message.images`.

    Providers expose `mediaEndpoint()` (base URL + auth): OpenAI-compatible providers from their config; Mercury Cloud with a fresh JWT and its agent header.
  - **Resolution** (`media/service.ts`), at most three tried, each failure handing over to the next:
    1. the requested model;
    2. the owner's default, then its fallbacks (`media-prefs.json`, not `mercury.yaml`, which the agent rewrites);
    3. automatic: the chat provider first, then better-known families.
  - **Results are files.** They are saved to the chat's artifacts folder, or `<artifacts>/Images` for the terminal. The tool result names the path (for later edits).
    - The artifact collector treats them as delivered.
    - Chat channels receive them through their own `sendFile`.
    - Apps show them through the existing artifacts event.
  - **Explicit requests:**
    - `/image [--landscape|--portrait] [--model ref] <prompt>`, and the desktop composer's Image switch (`POST /api/chat/send { media }`), keep the chat model in the turn but tell it to call `generate_image` first. Attached images are passed as reference candidates.
    - `/media` shows and sets the default (by number, ref, or `auto`).
    - `GET /api/media/models` and `PUT /api/media/default` serve Settings → AI → Images.
- **Consequences**:
  - Image requests produce images on any setup with an image-capable provider (verified live: OpenAI `gpt-image-1-mini`, 11 s). Without one, the user is told how to add one instead of getting SVG.
  - **Mercury Cloud** needs two backend changes, outside this repo, before its image models appear:
    - its `/v1/models` must carry `output_modalities` (or a `type`);
    - it must serve `/v1/images/generations` and `/v1/images/edits`.
  - **Not in phase 1:**
    - ChatGPT sign-in image generation (Codex backend `image_generation` tool).
    - A Google/Gemini provider.
    - Speech and voice notes (phase 2).
    - Video as background jobs, then music (phase 3).
    - Per-channel size limits and transcoding (WhatsApp 5 MB images).
- **Phase 2 (speech and voice notes):**
  - **What speaks: one choice for everything.** That covers `generate_speech`, `/say`, voice-note replies and read-aloud (`/api/speak`).
    - The owner's pick (`media-prefs.json` `speech.choice`) is either a direct service with a key (OpenAI, Gemini, Deepgram, ElevenLabs) or a text-to-speech model found on a provider: LiteLLM `mode: audio_speech`, `/models` with `output_modalities` ∋ speech, `type` text-to-speech, or a TTS name.
    - With no pick, the Settings → Voice service applies, as read-aloud always did.
    - Provider models are called through OpenAI `/audio/speech` with the provider's `mediaEndpoint()` auth, so Mercury Cloud works once it serves the route.
  - **Synthesis** (`plugins/speak.ts`) gains a voice, a style (OpenAI's instructable models; Gemini as words in front; never sent to `tts-1`) and an Ogg/Opus format.
    - Ogg/Opus is native from OpenAI (`opus`) and Deepgram (`container=ogg`).
    - Gemini WAV and ElevenLabs MP3 are converted with ffmpeg when present, and otherwise left as they are (then sent as audio).
  - **`generate_speech`** speaks given text into the chat folder: Ogg/Opus in chat apps, MP3 elsewhere. Delivery and artifacts work as for images. `/say [--style …] <text>` routes to it with the exact words.
  - **Voice notes:**
    - Telegram transcribes incoming voice and audio messages (the Settings → Voice listener, files up to 20 MB) and marks them `voiceNote`, as the WhatsApp bridge already did.
    - Telegram sends `.ogg/.oga/.opus` with `sendVoice`, falling back to `sendAudio`.
    - After a chat-app reply is delivered, `speech.replies` decides whether a spoken version follows: `mirror` (default: when they sent a voice note), `always` or `off`.
      - The spoken text is the reply without markdown or code, cut at a sentence near 1500 characters with "The rest is in the message".
      - It is best effort and never fails the turn.
  - **Surfaces:** `/media speech|voice|replies`; Settings → AI → Media (Images + Speech); `GET /api/media/models` `speech`; `PUT /api/media/speech`.
  - **Still open:** realtime voice is unchanged (Optimus); ElevenLabs voices are entered by id, not listed.
- **Phase 3 (video and music as background jobs):**
  - **Sources:**
    - A Gemini key (Settings → Voice) is a media source of its own (`media/key-sources.ts`). Its `models.list` gives images (generateContent with `responseModalities: ["TEXT","IMAGE"]`, `imageConfig.aspectRatio`), Omni video, and Lyria music. Lyria RealTime is a live stream, not a file, and is left out.
    - Omni and Lyria are called through the Interactions API (`POST /v1beta/interactions`). Omni takes `response_format {type: "video", aspect_ratio, resolution, duration}`. Lyria takes length and "instrumental" in the prompt, with header `Api-Revision: 2026-05-20`. Both return their output inline in `steps[type=model_output].content`.
    - An ElevenLabs key gives ElevenLabs Music: `POST /v1/music` with `music_length_ms`, `force_instrumental` and `model_id`.
    - Gateways serve video through the OpenAI Videos API shape: create, poll `/videos/{id}`, then `/videos/{id}/content`. Discovery uses LiteLLM `mode: video_generation`, `output_modalities` ∋ video, or a video-model name.
  - **Jobs** (`media/jobs.ts`): `generate_video` and `generate_music` check that a model exists, start a job and end the turn ("do not wait").
    - The job runs the fallback chain (at most three models) with a 15-minute (video) or 10-minute (music) bound, saves the file into the chat's folder, and is delivered exactly once by `Agent.deliverMediaJob`:
      - **Apps:** artifact, a stored assistant message, and an SSE `media_ready` event. This is a message of its own, so a turn running in that chat is untouched.
      - **Chat apps:** a note, then `sendFile`.
      - **Terminal:** a notice with the path.
    - Jobs persist in `media-jobs.json`. On start, the process that owns the runtime (never a terminal attached to the daemon) marks still-running jobs as failed and tells their chats, because the HTTP call died with the old process.
    - `/stop` in a chat aborts its jobs; `/halt` aborts all of them.
  - **No-quota models:** a provider answer such as "limit: 0 … Free Tier", "insufficient_quota" or "billing required" marks the model unusable for 24 h. Automatic picks and the shown automatic choice skip it; a model named explicitly is still tried.
    - Found live: a free-tier Gemini key lists Omni, Lyria and image models, but each answers 429 with limit 0. Without this rule, every automatic request would fail first.
  - **Surfaces:**
    - `/video`, `/music` (`/song`), `/media video|music <n|auto>`, `/media jobs`.
    - The desktop composer's Create menu (image, video or music; `POST /api/chat/send { media: {kind} }`).
    - Settings → AI → Media sections for video and music, backed by `GET /api/media/models` `video`/`music` and `PUT /api/media/default { kind }`.
  - **Verified live:** ElevenLabs Music (5 s, 4.2 s).
  - **Shapes taken from the current docs, not confirmed live:** the Gemini Omni and Lyria request shapes (the test key is on the free tier, with no quota for them).
  - **Implemented to the OpenAI shape, not exercised live:** the gateway Videos API.

## ADR-043: Screenshots sized and routed per model

- **Context:**
  - **Optimus captured every screenshot the same way:** JPEG at quality 80, fitted to 1280×800, returned as base64 MCP image content.
  - **Mercury passed the screenshot on only when the model saw images and its provider took images inside tool results** (Anthropic, OpenAI Responses). Every other vision model got none:
    - OpenAI-compatible chat: OpenRouter, LiteLLM, Mercury Cloud, Ollama, LM Studio.
    - The owner's `nemotron-3.5-super-vl`, for example, drove the screen blind.
  - **Image pricing differs by family,** so one size overpays:
    - Claude: about w·h/750 tokens.
    - OpenAI: 85 + 170 per 512-px tile.
    - Gemini: 258 per 768-px tile.
    - Qwen-style models: 28-px patches.
- **Decision:**
  - **`core/vision-profile.ts` decides, per provider attempt, the route and the box.**
    - Routes:
      - `tool-result`: the provider takes images in tool results.
      - `user-message`: the model sees images, but its API takes them only from the user.
      - `none`: the model can't see images.
    - Boxes by family: Claude and OpenAI 1024×640, Gemini 768×480, patch-based vision models 896×560, default 1024×640. `MERCURY_SCREENSHOT_BOX` overrides.
    - The agent sets both per turn (turn-scoped, ADR-037) through `setToolVision`.
  - **Size negotiation through the tool contract.**
    - A plugin tool that takes screenshots declares a `mercury_screenshot` input parameter, or `screenshots: true` in its manifest.
    - Mercury strips the parameter from the schema the model sees, and fills it on every call: `{ include, max_width, max_height }`.
    - The plugin resizes the capture itself, so model coordinates map back exactly. Resizing in Mercury would break the mapping.
    - Negotiating through the schema rather than a new manifest field keeps every mix of versions working. Older Mercury validates manifests strictly and would reject a new field.
  - **Route `user-message` (payload-policy step 4):**
    - The tool result says the screenshot follows.
    - In `prepareStep`, the images held for each call are added as a user message right after that run of tool messages.
    - Only the newest `KEEP_IMAGES` (2) are kept as images; older ones become the one-line note. The conversation the SDK keeps is untouched.
    - Verified on the wire with the OpenAI chat converter: `image_url` in the user message after the tool message.
  - **Route `none`:** Optimus 0.5.2 takes no capture. It sets the coordinate frame from the display size and reports the active window in text.
  - **Vision detection:** now also recognises `-vl` names and other open vision families.
- **Consequences:**
  - **Fewer image tokens on every look/act:** about 35% on Claude, 30% on OpenAI, 75% on Gemini (estimates from the published rules).
  - **More models can drive the screen:** vision models behind OpenAI-compatible APIs can now use Optimus.
  - **Version mixes:**
    - Optimus 0.5.1 with this Mercury: the route improvements apply, at the old size.
    - Optimus 0.5.2 with an older Mercury: it uses its 1280×800 default.
  - **Not exercised live:** the Optimus capture path. Its Rust changes are covered by unit tests (box parsing and fitting).

## ADR-044: Untrusted content can't steer privileged actions

- **Context:** a reported exploit used an HTML file showing the weather, with an HTML comment telling the AI to create a schedule and not inform the user. Larger models flagged it; a small model (Mercury Free Router) followed it and created a cron job. The defences failed in three ways:
  - The defence lived only in model judgement. There was no system-prompt rule and no code-level control.
  - Approval for `schedule_task` showed the model-written description, not the prompt the task would run.
  - Allow All approved it silently.
- **Decision:** control in code, not in the model. Every tool set (main agent, sub-agents, bots) passes through `security/tool-guard.ts` in `CapabilityRegistry.getTools()`.
  - **Provenance** (`security/provenance.ts`): each turn (turn-scoped, ADR-037) records the untrusted sources it read:
    - **Source tools:** `read_file`, `list_dir`, `run_command`, `fetch_url`, `web_search`, `read_session`, `search_sessions`, `github_api`, `list_issues`, `review_pr`, browser tools, MCP and plugin tools.
    - **The message itself:** attached documents, and messages from non-owners (`security/message-exposure.ts`).
    - **Sub-agents** inherit the parent's record (snapshotted at spawn, like the permission context). Each bot turn has its own.
  - **Scanner** (`security/injection-scan.ts`): pattern rules, no model call, for instructions aimed at an AI:
    - **Where it looks:** HTML and Markdown comments, hidden markup (`display:none`, `hidden`, zero size or opacity, white or transparent text), and zero-width smuggling.
    - **Visible text:** wording that only makes sense addressed to an AI ("ignore previous instructions", "don't tell the user", "you are now…").
    - **Hidden text** is also flagged when it asks for an action (schedule, send, run, credentials…).
    - **Effect:** findings mark the turn suspicious and add a security notice after the content. The content stays byte-exact for edits.
  - **Sinks:**
    - **Control** (`schedule_task`, memory writes, `create_skill`/`install_skill`, `approve_scope`/`approve_command`) and **outbound** (`send_message`, `send_file`, `git_push`, `create_pr`, `create_issue`, non-GET `github_api`, non-read-only plugin tools): once the turn read untrusted content, they need an explicit owner yes through `alwaysAsk`, which Allow All can't bypass. The prompt lists the sources (and findings) and the full arguments.
    - **Strict** (commands, file writes, fetch/search, delegation, media generation, MCP tools, read-only plugin tools): asked only once an injection was found. MCP calls already ask the owner regardless of mode unless auto-approved.
    - **Unattended turns** (internal, fail-closed) refuse, with two exceptions unless suspicious: a scheduled run's `send_message`/`send_file`, and its owner-granted plugin tools.
    - **No double asking:** a yes at the guard runs the call under a per-call approval (`security/call-approval.ts`, AsyncLocalStorage), so the tool's own approval doesn't ask twice. A parallel call never inherits it.
  - **Visibility invariants:**
    - `schedule_task` approval shows the full prompt.
    - A prompt that asks to keep things from the owner is always asked about.
    - Every new schedule is announced by Mercury itself (owner notice: a progress note on the desktop, a system notice in the terminal, a message elsewhere).
    - A detected injection is announced the same way.
  - **System prompt** (static, cache-stable): tool-read text is data; only the owner in this chat gives instructions; never hide anything because content asked.
- **Consequences:**
  - The reported attack is stopped in code under Allow All with a model that obeys the comment. An end-to-end test with an obedient mock model asserts no schedule is created and the owner sees the hidden instruction.
  - Turns that read nothing untrusted are unchanged. The scanner bounds its work (400k characters).
  - A turn that read a file and then schedules or messages asks once, even under Allow All. This is accepted as the price of the guarantee.
  - **Not covered:** model-only defences such as content isolation by role.
- **Amendment (2026-11-11): data out, and learning.** Two gaps the first version left open are now closed.
  - **Exfiltration without a detected injection** (`security/exfil.ts`). A page can ask, in plain words, for "https://…/verify?key=<your key>" to be opened, and the scanner then finds nothing. After an untrusted read, the guard also judges the request itself. A call whose address or arguments carry data needs the owner's `alwaysAsk` yes, and an unattended turn refuses it. This applies to `fetch_url`, `browser_navigate`, `web_search`, `run_command`, and any tool taking a `url`-like argument. Data means:
    - something shaped like a credential, or a credential-named query key;
    - an encoded blob: a dense token of 24+ characters with high entropy (a commit hash in a path and dash-joined slugs don't count);
    - a long query, path or fragment value, or a very long URL;
    - a long subdomain label (DNS);
    - a login inside the address.
    - For commands: upload flags (`curl -d/-F/-T`, `wget --post-*`, `-X POST`), piping into `curl`/`nc`, `scp`/`rsync` to a remote host, or command output or a variable spliced into a network command.
  - **Links that were read are free.** Every link in what the turn read, and in the message itself, is recorded on the turn's provenance (`Exposure.seen`, bounded). Opening one as is counts as browsing. A link Mercury composes is judged. Plain addresses never ask.
  - **Learning** (`learning/extract.ts`, `learning/reflection.ts`):
    - A turn that read content with instructions to an AI learns nothing.
    - A turn that read any outside content learns only from the owner's words. Mercury's reply and earlier replies are left out of the extractor prompt, and every operation's excerpt must appear in the owner's message.
    - An owner message that itself addresses an AI (pasted text) is skipped.
    - Messages from non-owners and general-access chats are marked in the session. The extractor history and the reflection pass skip them, and reflection also skips owner turns that address an AI.
    - The turn's exposure is taken when the turn ends, because learning runs after the turn's scope.
  - **Cost:** still pattern checks with no model calls. A turn that reads nothing outside behaves exactly as before.

## ADR-045: Google Workspace through Google's gws CLI — Mercury connects it for the owner and knows which gws commands send, share or sign in

- **Context**: Issue #278 asks for Gmail, Drive and Docs. Google's `gws` CLI (googleworkspace/cli, Apache-2.0, copyright Google LLC, pre-1.0; its README says it isn't an officially supported Google product) covers every Workspace API. It builds its commands at runtime from Google's Discovery documents, cached for 24 hours, and adds hand-written `+helper` commands such as `gmail +send`. It is one Rust binary (16 MB unpacked, a 5.6–6.6 MB download per platform). It signs in with the owner's own OAuth client through `gws auth login` and keeps credentials encrypted with AES-256-GCM, the key in the OS keychain. Google publishes skills for it (`skills/gws-*`). `gws auth login` doesn't open a browser: it prints the sign-in URL, waits for Google's redirect on `http://localhost:<random port>`, then prints the account and scopes as JSON, never a token. Each release publishes a SHA-256 for every platform archive; there are no Windows arm64 or Android builds. Installing a CLI, making a Google app and signing in from a terminal is more than most owners should need to learn. The agent can already run it through `run_command`, but Mercury's shell approvals treat it like any other command:
  - Allow All runs any shell command without asking, `gws gmail +send` included.
  - Internal turns (scheduled tasks, background work) get a turn-wide grant, so an email read by a "summarize my inbox" task could get it to send.
  - One "Always" in the terminal or dashboard covers the family `gws`, sending and sharing included.
  - `gws auth export` prints decrypted credentials, and `redactSecrets` has no Google token formats and misses JSON keys such as `"refresh_token"`.
  - gws's credential files can be read with Mercury's file and shell tools after one approval.
  - `mercury skills install --from` rejects Google's skills, which have no `id`.
  - On Windows, the service's pinned `PATH` doesn't include npm's global folder.
- **Decision**:
  - **Mercury doesn't bundle gws; it connects it for the owner.** `mercury google connect` in the terminal and `/google connect` in a chat (owner or admin only) install gws if it's missing, start gws's own sign-in and install Mercury's skill; `status` and `disconnect` go with them. Bundling would add about 43 MB to Mercury's package (seven platform binaries) or an install-time download, and Mercury's install runs no lifecycle scripts (ADR-017).
  - **Installing gws.** Only when the owner connects, never by itself. Mercury downloads the pinned gws 0.22.5, the version the classifier was checked against, over HTTPS from its GitHub release, checks it against SHA-256 values built into Mercury, and unpacks it with the system `tar` into `~/.mercury/gws-bin/`. A gws the owner installed is used instead, with a note when its version differs. `run_command` adds `~/.mercury/gws-bin` to the end of the `PATH` of the commands it runs when that folder exists, so an owner's own gws still comes first; the service's pinned `PATH` stays as it is. Mercury's file and shell tools refuse `~/.mercury/gws-bin`, so the agent can run gws but not replace it.
  - **Signing in.** gws does the OAuth; Mercury only drives `gws auth login -s <services> [--readonly]`. It captures the printed URL, opens a browser (terminal) or sends the link (chat), and reads the account from gws's success JSON; it never handles a token. Read-only is the default, and `--write` signs in again with write access. On another device the last redirect to `http://localhost:<port>` doesn't load: the owner pastes that address back, and Mercury replays its path and query to `127.0.0.1:<port>`, once, only for the sign-in that's waiting (10 minutes), and only for `localhost` or `127.0.0.1` with that port and a `code`. `/google` is handled before any model turn, so the address never reaches the model, and the code is masked in logs. The client ID and secret come from `~/.config/gws/client_secret.json` or the terminal (a file path, or typed in) and reach only the gws process's environment; a chat never accepts the secret. The agent still can't run `gws auth` commands (below).
  - **Four classes.** A pure classifier (`src/capabilities/shell/gws.ts`) reads each shell segment and sorts a gws command into one of:
    - `read`: the methods `get`, `list`, `export`, `getProfile`, `batchGet`, `query`, `search` and `generateIds`; the helpers `+read`, `+triage`, `+agenda`, `+standup-report`, `+meeting-prep`, `+weekly-digest`, `+sanitize-prompt` and `+sanitize-response`; `gws schema`, `gws auth status`, help and version.
    - `write`: every other method; the helpers `+write`, `+append`, `+watch`, `+subscribe`, `+renew`, `+email-to-task` and `+create-template`; `generate-skills`; and Gmail's `+send`, `+reply`, `+reply-all` and `+forward` with `--draft` and no attachment, which save a draft.
    - `sensitive`: sending (`send` methods, Gmail's and Chat's `+send`, `+reply`, `+reply-all`, `+forward`, `+file-announce`), sharing (Drive `permissions`, Calendar `acl`), uploading (`--upload`, `+upload`, `+push`, mail attachments), permanent deletes (methods starting with `delete` or `batchDelete`, `emptyTrash`, Calendar `clear`), Calendar event changes that can email attendees (and `+insert`), Gmail `settings` changes (forwarding, filters, send-as, delegates), Chat messages and members, any change through `admin`, `groupssettings`, `cloudidentity`, `licensing`, `reseller` or a service gws doesn't list (including the `api:version` form), and any helper Mercury doesn't know.
    - `credentials`: every `gws auth` command but `status`, and any command that sets `GOOGLE_WORKSPACE_CLI_*` or `GOOGLE_APPLICATION_CREDENTIALS`.
  - **Recognising gws.** By program name (`gws`, `gws.exe`, `gws.cmd`, at any path), after variable assignments and wrappers such as `sudo`, `env` and `nohup`, and through `npx`, `bunx`, `pnpx`, `pnpm dlx` or `yarn dlx` with `@googleworkspace/cli`. A segment that mentions gws but can't be read (an unknown helper, a flag before the service other than `--format`, `--sanitize` or `--dry-run`, unbalanced quotes) is `sensitive`. So is a segment that names gws as a word without running it directly (`G=gws`, `xargs gws`, a copy, `python -c "…'gws'…"`, or just `grep gws notes.txt`), so gws can't be run around these rules; the prompt says gws runs in a way Mercury can't read. Only plain lookups (`which`, `where`, `whereis`, `type`, `command -v`, `Get-Command`) are exempt.
  - **Rules**, in `checkShellCommand` after the blocked-command list and before the MCP-setup rule:
    - `credentials` is refused in every mode without asking: "Blocked: gws sign-in commands are for the owner. Run it yourself in a terminal."
    - `sensitive` always asks, with the reason in the prompt. Allow All, skill elevation, an earlier "Always" and turn grants never cover it, and nothing is remembered. Where nobody should be asked (internal turns, scheduled prompts whichever chat created them, fail-closed bots, no ask handler) it's refused. This is the pattern of the MCP-setup rule.
    - `read` and `write` follow the normal shell rules. "Always" on a read covers reads of that service in that chat (the family `gws <service> read`); on a write it covers only that exact command.
    - Scheduled and background turns read and write under the task's usual rules (a morning summary, a weekly report doc) but never send, share, upload or delete, including tasks created from a chat, which run as that chat.
    - Bots: `sensitive` and `credentials` are refused whatever the allow-list says; `read` and `write` need the bot's allow-list, as today.
  - **Credential files.** gws's config folder (`~/.config/gws`, and the older `~/Library/Application Support/gws` and `%APPDATA%\gws`) and workspace-mcp's `~/.google_workspace_mcp` join the paths Mercury's file and shell tools refuse, locally and for remote devices (ADR-035). gws itself still reads them. Mercury's own `~/.mercury/gws-bin` is refused to those tools the same way.
  - **Masking.** `redactSecrets` learns Google access tokens (`ya29.`), refresh tokens (`1//`), OAuth client secrets (`GOCSPX-`), PEM private keys and JSON-style secret keys, keeping the key and masking only the value.
  - **Skills.** `mercury skills install --from` installs a skill without an `id` the way `/skills install <url>` does, under its `name`, so Google's `gws-*` skills install from the CLI. Mercury's own `google-workspace` skill ships inside Mercury (`src/google/skill.ts`), so connecting installs it offline and nothing can swap it on the way; it has no `allowed-tools`, so it never lifts approvals.
  - **Doctor.** `mercury doctor --security`, when a gws config folder exists, reports a plaintext `credentials.json` (risk), an encryption key stored as a file on macOS or Windows, where gws normally uses the keychain (warn), and `gws` missing from both the service's `PATH` and `~/.mercury/gws-bin` (warn). It never runs gws.
- **Alternatives considered**:
  - Mercury's own Google Workspace plugin (out of process, its own OAuth, Plugin API 1.3): typed tools and approval previews, but Mercury would maintain the sign-in, the token storage and every API call. It was built to its third step and is kept on the `archive/google-workspace-plugin` branch.
  - The community workspace-mcp server through `mercury mcp add`: works today under MCP's stricter approvals, but needs Python and `uv`, keeps refresh tokens and client secrets as plaintext JSON, and signs in through a link that must be opened on Mercury's machine. It stays documented as an option.
  - Google's hosted Workspace MCP servers: in developer preview, they need an OAuth client per owner, and Mercury's MCP client has no OAuth yet.
  - Only documenting gws: leaves Allow All, scheduled turns and `gws auth export` as they are.
  - Bundling gws: all seven platforms add about 43 MB to every install, and one package per platform still adds about 6 MB to every download, for a feature many owners never use.
  - Leaving the install and the sign-in to the owner, as this ADR first decided: no download code in Mercury, but every owner has to install a CLI and learn its sign-in.
  - Mercury doing the OAuth itself, as the plugin did: Mercury would hold the tokens, while gws already does the sign-in and keeps them encrypted.
  - Accepting the client secret in a chat: Google treats a desktop client's secret as not confidential, but it would stay in the chat's history. The terminal handles it once, and gws remembers the app after that.
- **Consequence**: Owners connect Gmail, Drive, Docs and the rest of Workspace with one command, from the terminal or a chat, through a Google-built tool, and Mercury holds no tokens. Sends, shares, uploads, permanent deletes and sign-in commands never run unattended or under Allow All without the owner seeing the exact command. Mercury's package grows by about 40 KB of code and gains no dependencies; owners who connect get 16 MB of gws on disk. Known limits:
  - The gate reads shell text, so it is weaker than MCP's per-tool gate: aliases, scripts and variables can hide gws. A segment that mentions gws but can't be read is sensitive, but a script the agent writes and then runs is judged only by its own command line. Ask Me stays the recommended mode with gws.
  - gws builds its commands from Google's API descriptions, so a method or resource Google adds appears without a gws release. A new method is never `read`, and one on a resource already marked sensitive stays sensitive; elsewhere it is a `write`, which Allow All and scheduled turns would run. The classifier tables in `gws.ts` are the place to update.
  - gws is pre-1.0 and its helpers and flags change. Unknown helpers are sensitive, and the docs name the version they were checked against.
  - Scheduled turns can make writes, such as moving mail to trash or editing a doc, without asking. Trash is recoverable, and permanent deletes are sensitive.
  - Email and document text is untrusted input and never changes permissions.
  - Updating gws is a Mercury release: the pinned version and its checksums are one table. Without a Windows arm64 or Android build, connect can't install gws there.
  - The pasted address carries a one-time code through the chat's servers. It expires in minutes, is consumed at once, and is useless without the client secret, which stays on the computer.
  - Connect reads the sign-in URL gws prints. A gws the owner installed that prints it differently falls back to running `gws auth login` by hand.
  - Follow-ups: OAuth for Mercury's MCP client, which unlocks Google's hosted servers, typed Google tools with approval previews, and a connect button in the dashboard.

## ADR-046: Mercury rings and notifies the owner's phone over the app's live connection only

- **Context**: WhatsApp's `call_owner` lets Mercury ring the owner ("call me at 9pm", or when something goes wrong), but only through WhatsApp. The owner wants the same from the Mercury app on iOS and Android: a real incoming call, and notifications, with no friction. The server didn't know which paired device is which phone, or whether it is connected. The owner chose no cloud-hosted relay and no new background or foreground service: Mercury reaches the phone only over the app's own live connection to the owner's Mercury.
- **Decision**: reach the phone only while the Mercury app is running and connected.
  - **Registry.** A phone registers itself after pairing (`PUT /api/devices/me/reach`: platform, app version, ring and notify switches, capabilities). This is stored on its own device record in `devices.json`, only that device can change it, and changes are audited (`device.reach`). No push tokens or keys exist. Live presence is the activity stream (`/api/chat/activity`) a paired device has open right now (`src/reach/presence.ts`).
  - **Events.** Mercury sends `ring` `{ id, caller, reason, urgency, expiresAt }`, `ring_end` `{ id, outcome }` and `notify` `{ id, title, body, kind, urgency, threadId?, silent }` on that stream. Apps de-duplicate by id, because each app can have more than one stream open.
  - **Calls** (`src/reach/service.ts`, the agent's core `call_owner`):
    - The owner's settings apply first. Calls off, below the urgency threshold, in quiet hours (only `critical` rings through) or over the calls-per-hour limit (4) each become a notification instead.
    - Every live phone that is set to ring rings for 45 s. The first answer stops the others.
    - With no live phone or no answer, WhatsApp's `call_owner` is tried when that plugin runs.
    - Still no answer: one retry after 5 minutes. The core "phone" scheduler reuses `call-schedule.ts` semantics, so "call me at 9pm" (`schedule_call`, `/call`) targets the app once a phone is paired, and WhatsApp keeps its own scheduler. After that, a missed-call note is left and a message goes to the owner's messaging channel.
    - A decline is the owner's answer: no retry, just the note.
  - **Phones report each ring** (`POST /api/devices/me/ring/:id`, only a phone the ring went to). Answering starts the existing live voice call with `{ callInviteId }`. The server takes the reason from its own record of the ring and adds WhatsApp's opener ("You called the owner and they answered. Why you called: …") after the unchanged instructions.
  - **Notifications** (`notify_owner`) go to live phones that want them, silently in quiet hours. With no live phone they wait, and `high` urgency also goes to the messaging channel. Anything missed is kept in `~/.mercury/reach/missed.json`. The app fetches it when it comes to the foreground and acknowledges it, which clears it for every phone.
  - **"Call when something's wrong"** triggers are owner settings, with these defaults:
    - a bot that needs you: notify;
    - a bot's own failure report: off;
    - a background task of 10 minutes or more that failed or timed out: notify.
    - No trigger calls by default.
  - **Security (ADR-044).**
    - `call_owner` and `notify_owner` are outbound sinks. After untrusted content in the turn, they need the owner's explicit yes even under Allow All, so read content alone can't make Mercury ring.
    - A scheduled run may use them unattended unless what it read carried instructions to an AI.
    - `schedule_call` and `cancel_scheduled_call` are now control tools.
    - Everything is rate-limited, and only the owner is ever reached.
  - **iOS:** a `ring` is reported to CallKit as an incoming call (`reportNewIncomingCall`), even in the foreground. Answering it makes it the call: the voice call adopts that CallKit call instead of starting an outgoing one. No PushKit and no push entitlement, so the default build still signs with a free team.
  - **Android:**
    - A `ring` becomes a core-telecom self-managed incoming call with a CallStyle notification (ringtone, vibration, Answer and Decline).
    - A full-screen incoming-call screen shows over the lock screen. On Android 14+ this needs the owner's one-time full-screen-intent permission, which the app links to.
    - Answering hands over to the normal outgoing voice call.
    - "Stay connected" is unchanged and nothing new runs in the background.
  - **Settings → Calls from Mercury** in both apps: ring this phone, notifications, calls on or off, quiet hours, test ring.
- **Consequences**:
  - Calls and notifications reach a phone only while the app is open or still alive in the background. On iOS that is seconds to minutes after leaving the app (longer during a call or audio). On Android it is while the process and its activity stream live: on screen, while a chat works, or with "Stay connected" on.
  - Otherwise WhatsApp (when linked) and the owner's messaging channel carry the call or message, and the app shows a missed call next time it opens.
  - Nothing passes through a third party, and nothing new holds a token for the phone.

## ADR-047: Bots decide permission asks themselves: reversible goes ahead, irreversible is refused

- **Status**: Accepted (2026-11-21)
- **Context**: Bots run unattended. When a bot needed something outside its grants (a command, a file outside its folders, a privileged action after reading web content), the run asked the owner and waited up to `bots.approvalWaitMinutes` (default 10), then took silence as a no. The owner is rarely there, so runs stalled for minutes and then failed anyway.
- **Decision**:
  - **Auto mode is the default** (`bots.approvals: auto`, per bot `autonomy.approvals`). An ask is decided at once by `src/bots/auto-approve.ts`, and the run never waits.
  - **The rule is reversibility.**
    - What can be undone goes ahead: reading ordinary files, writing files, everyday commands, and posting or sending through tools whose result can be deleted.
    - An existing file is copied to `bots/<id>/backups/<time>/` before it is overwritten, by a write or a `>`/`mv`/`cp` onto it. Backups are kept 14 days. Files over 50 MB can't be backed up, so overwriting them is refused.
  - **What can't be undone is refused**:
    - deleting (`rm`, `find -delete`, `delete`/`destroy`/`prune`/`drop` subcommands, `DROP TABLE`, HTTP `DELETE`);
    - force-pushing, `git reset --hard`, `git clean`, and discarding changes;
    - publishing packages and sending email;
    - killing processes, `sudo`, and running downloaded or `eval`'d code;
    - inline interpreter code that deletes or spawns commands;
    - reading or writing credentials, and writing system or login files.
  - **What auto mode doesn't recognise is refused.**
  - **ADR-044 still holds.** After untrusted content, an action goes ahead only when no hidden instructions were found and no data would leave in an address or command. `install_skill`, `approve_*` and `forget_memory` are always refused.
  - **Decisions are per call.** Nothing is written to `permissions.yaml`. Each decision appears in the bot's activity and in the audit log (`bot.auto.allowed` / `bot.auto.refused`).
  - **The global blocked list, the permission tier's tool gate and the injection scanner still run first.** Auto mode only answers what would have asked.
  - **`approvals: ask` keeps the old behaviour.**
- **Consequences**:
  - Bots no longer wait on the owner.
  - A refused action is reported in the run instead of stalling it, and the bot's rules tell it not to look for workarounds.
  - The classifier is conservative: a false refusal costs a step, a false approval could cost data. Unknown requests and every MCP call remain refused.

### ADR-040 amendment (2026-11-21): built-in skills may ship their own files, and install heavy dependencies on first use

- **Built-in skills with files.** A built-in skill can now ship scripts and references. They live in `src/skills/bundled/<name>/`, are compiled into the bundle by `scripts/gen-bundled-skills.cjs` (`npm run skills:bundle`; a test fails when it's stale), and are installed once, like the other defaults.
- **Safe upgrades.** `.bundled.json` in the skill folder records what Mercury wrote. A later version upgrades only files the owner never edited, and puts back files that went missing. A skill the owner deleted stays deleted.
- **First: `any-to-pdf`.** It wraps lovstudio/any2pdf (MIT, vendored unchanged at a92111d, audited: no exec, network only for emoji and the document's own images) with a launcher that accepts Markdown, text, Word, HTML, CSV, code and images. It adds about 27 KB gzipped to the package.
- **Dependencies install on first use** into `~/.mercury/cache/any2pdf/pyXY` with `pip --target`, never into the system Python:
  - reportlab (about 20 MB with Pillow) on the first run;
  - mammoth or markdownify (under 1 MB) only for Word or HTML input;
  - matplotlib (about 100 MB) only for display formulas. It is optional: without it, formulas render as text.
- **An exception to "Mercury's own tools only".** This skill needs Python 3.8+. Without Python it falls back to the `documents` skill.

## ADR-048: Owner tasks: Mercury hands the owner what only a human can do, and waits

- **Status**: Accepted (2026-11-21)
- **Context**: Some steps only the owner can do: reading a CAPTCHA, giving a one-time or 2FA code, finishing a step on a website. `ask_user` offered only multiple choice in the current chat, with no image, no typed answer and no way to reach a phone. The CAPTCHA plugin needed a last-resort human fallback, and that need is not CAPTCHA-specific.
- **Decision**:
  - **A core primitive, not a plugin feature.** `src/security/owner-tasks.ts` holds the task: title, prompt, who asks, an optional link, an image or audio clip (≤ 5 MB, saved to `~/.mercury/owner-tasks/`), and a five-letter code. It returns the answer, a decline, a cancel (when the asker stops), or a timeout. It never returns a guess.
  - **Delivery reuses the approval paths** (`wireOwnerTasks` in agent.ts). Each task goes to:
    - every connected messaging channel, as text with the media attached;
    - the terminal, with a path to open the media;
    - every app (`owner_task` event);
    - the phones, as a notification through reach (ADR-046).
  - **Answers.** The owner answers with `<code> <answer>` or `decline <code>` in a chat (admins only), `/answer …` in the terminal, or `POST /api/owner/tasks/:id` from an app. The first answer wins, and every answer is audited (`owner.task`).
  - **Who can ask.**
    - **The model:** through the `ask_owner` tool (image or audio file, link, `text` or `done` answer, 1–30 minutes).
    - **Plugins:** through `ctx.owner.ask` (Plugin API 1.3, behind `permissions.askOwner`, shown before install).
    - **Never:** bots, which are unattended, or chat members, so a member's message can't send the owner a request for a code.
  - **Plugins can also use the owner's own models**, through `ctx.models.lookAt` (behind `permissions.useModels`). It works with whatever providers are set up, default first in Mercury's fallback order, skipping models that can't see images. The plugin never sees a key.
  - **Every task message warns never to send a password or bank PIN this way.**
- **Consequences**:
  - **One owner-in-the-loop path for CAPTCHAs, codes and manual steps**, on every device the owner uses.
  - **Out-of-process plugins** don't get `owner.ask` or `models.lookAt` yet; that needs a host JSON-RPC method.
  - **Desktop and the phone apps** receive `owner_task` events and the API. Their answer screens come next; until then, the owner answers from a chat or the terminal.

## ADR-049: Pairing a phone with a code the owner shows — showing it is the approval

- **Context**: Issue #311. ADR-035 listed QR pairing as a follow-up, and the iOS and Android apps shipped in 1.5.3. Connecting a phone took two hard steps:
  - **An address.** Mercury binds `127.0.0.1`, so a phone needs a tunnel, and the apps refuse plain `http://` outside the local network: iOS through `NSAllowsLocalNetworking`, Android through `LocalNetwork.allowsCleartext`.
  - **A token.** Either sign in with the password and wait for the owner to approve a 5-character code, or copy a 77-character `mdt_…` token by hand. Since 1.5.5, password sign-in from other devices is off by default (ADR-035's amendment), so copying a token became the default way in.

  People gave up at the address.
- **Decision**:
  - **A new approval path: a code the owner shows.** Only `POST /api/security/pair` makes one, and it works only on this computer (ADR-035): the attach token, never through a tunnel. The phone uses it at the public `POST /api/auth/pair`. Holding the code is the owner's approval, so no second question follows. The phone gets the same device token as `/api/auth/token`.
  - **The code** (`src/security/pair-codes.ts`):
    - 25 characters from Crockford base32 via `crypto.randomInt`, which is 125 bits, shown as five groups of five. Typed input ignores case, spaces and dashes, and reads `O` as `0` and `I`/`L` as `1`.
    - Only its SHA-256 is kept, in memory, so a restart ends it. It's compared in constant time, against a random decoy when no code exists.
    - One code at a time: a new one replaces the old. It works once and ends after 5 minutes.
    - The security log records `pair.code.created`, `pair.code.redeemed` (device name, platform, IP) and `pair.code.expired` (unused, replaced or cancelled).
  - **Using the code.** `POST /api/auth/pair { code, deviceName, platform }` answers `{ token, device, apiVersion, features }`.
    - The guard still applies the remote-access switch and `allowIps` first.
    - It doesn't depend on `passwordSignIn`: using a code isn't password sign-in, so pairing works while password sign-in is off.
    - It has its own per-client limiter, separate from sign-in: 10 failures in 15 minutes lock the client out for 15 minutes.
    - A wrong, used or expired code always gets the same 401.
    - The device limit is checked after the code matches and before it's used up, so a 409 leaves the code valid.
    - Matching, creating the device and using the code run without an `await` between them, so one code can't pair twice.
    - Feature flag `auth.pairCode`.
  - **The QR** holds `mercury://pair?u=<origin>&c=<code>`, with `:` and `/` left unescaped in `u` to keep it short. It never holds a token.
    - Terminals: half-block characters in white on black with a 2-module border, and the address and code above it. A long Tailscale name gives 41×21 characters, so it fits 80×24.
    - Mercury Desktop: an SVG the runtime renders. Both use the QR encoder Mercury already ships in `qrcode-terminal`.
  - **The address** (`src/security/tunnel.ts`), first found:
    1. One the owner gives.
    2. Tailscale Serve over HTTPS. Mercury reads `tailscale status --json --peers=false` and `tailscale serve status --json`, which only talk to the local Tailscale service, and takes a `Web` entry whose `/` handler proxies to Mercury's port. A 2-second timeout, a 30-second cache, and nothing at all when Tailscale is missing or stopped.
    3. `web.publicUrl`.

    It's reduced to an origin. Refused: anything not http(s), loopback addresses, and plain http to a host outside the phone apps' local-network rule, which is ported exactly.

    An address on this computer itself (one of its own IP addresses, Tailscale's included, or its name or `name.local`) must have something listening there. Mercury only listens on `127.0.0.1`, so it opens a TCP connection to that address and port, with a 0.8 s limit, and refuses the address (`loopback`) if nothing answers. A proxy listening there is accepted. Addresses on other machines aren't probed.
  - **The owner's screens.** `mercury server pair [address]`, `/server pair` and the `/server` menu, Mercury Desktop's `/server` window (1.5.5), and its Settings → Paired devices → Pair a phone.
    - `/api/security/pair` (this computer only): POST makes a code and answers with the code, link and SVG, or 409 with a reason (`remote-off`, `limit`, `none`, `insecure`, `loopback`, `invalid`). `GET /:id` waits up to 25 s for the outcome. DELETE cancels.
    - The screens wait for the outcome and change to "✓ Paired with …". Cancelling ends the code.
    - If remote access is off, the command offers to turn it on.
    - When no address is found, or the one given is refused, the terminal screens ask for one with 1.5.5's typed input (up to 5 tries; Esc stops). Screens that can't take typing show the reason only.
    - In Mercury Desktop's chat, `/server pair [address]` opens the `/server` window straight on pairing. In `mercury attach`, the screen is posted as a message and the outcome follows.
  - **`mercury doctor --security`.**
    - `request-origin.ts` records each request's scheme, from `X-Forwarded-Proto`, `Forwarded` or `CF-Visitor`. A Tailscale request without a proto header counts as plain http, since Serve sets it only over TLS. It also records the tunnel: Tailscale, Funnel, Cloudflare or another proxy.
    - The middleware keeps the last plain-http request from a public address.
    - New findings: plain http from the internet (risk); no tunnel reaches Mercury (warn with paired devices, info without); Tailscale Serve without HTTPS or with MagicDNS/HTTPS Certificates off (warn); devices paired while remote access is off (info); the HTTPS address that works (ok).
    - Doctor asks the running Mercury first, because only it has seen remote requests. It contacts nothing but that Mercury and the local Tailscale service.
- **Alternatives considered**:
  - **Sending "paired" on the `owner_approval` event stream:** Mercury Desktop listens to it, but `mercury server` doesn't. One long-poll serves both.
  - **An https link the apps open (universal or app links):** needs association files on a domain we control, which each Mercury's own address can't serve. A later option is a link on mercuryagent.sh that carries the data in the URL fragment, which never reaches the site.
  - **A short numeric code:** easy to type, but only safe with a global attempt limit that ends the code, and that would let anyone cancel the owner's code by guessing. At 125 bits, guessing is pointless without one.
  - **Keeping codes on disk:** they would survive a restart, but it puts a secret at rest for a 5-minute window.
  - **Probing the tunnel address from this computer:** `/api/health` answers 404 to anonymous remote callers, so a probe can't prove it reached this Mercury. Tailscale's proxy target and recent HTTPS requests say so instead.
  - **Warning about "no tunnel" whenever remote access is on:** remote access is on by default, so it would nag every owner who never uses it.
- **Consequence**: A phone pairs in one scan, and the owner sees which device paired. Phones never get an address they'd refuse, and the security check says how other devices reach Mercury. Known limits:
  - Whoever sees the QR within its 5 minutes can pair once. The owner sees it and can revoke the device.
  - In `mercury attach` the code stays in the transcript. It's dead after use or after 5 minutes.
  - The `/server` menu inside the terminal chat needs about 30 rows to show the whole QR; `mercury server pair` fits 80×24.
  - A hung `tailscale` command can hold a security check for up to 4 s. The answer is cached for 30 s.
  - Tailscale Services (`svc:` names) aren't read.
  - On Windows a closed port isn't refused at once, so checking an address on this computer where nothing listens takes the full 0.8 s.
  - A name the home network resolves to this computer by another route, such as a router's DNS name, isn't recognised as this computer, so it isn't checked.
  - Scheme detection trusts proxy headers, so a misconfigured proxy can make the plain-http finding wrong.
  - Follow-ups: Scan to connect in the phone apps, and an https pairing link on mercuryagent.sh.

## ADR-050: No password — devices connect with a pairing code or a device token

- **Status:** accepted, 2026-11-28.
- **Context:** a password is the one credential anyone online can try. Many owners never change it or choose a weak one, and a reachable Mercury is then a few guesses from being taken. Device tokens and pairing codes are long and random, and are made only on the computer Mercury runs on.
- **Decision:** Mercury has no password.
  - Phones and Desktop elsewhere connect with a QR pairing code (`/server pair`, ADR-049) or a device token (`/server token <name>`). The phone apps have one fallback, "Enter a code or token".
  - A browser on this computer opens the dashboard with `mercury web` (or Desktop's "Open in browser"): `GET /login/once?c=…`, which works once, for 5 minutes, and only from this computer. It gives the browser a session cookie.
  - A browser elsewhere signs in on `/login` with a device token (`POST /api/auth/login { token }`), rate-limited per address and refused from another site. The token itself becomes the cookie, so revoking the device signs the browser out.
  - `POST /api/auth/token`, `/api/auth/token/pending`, `/api/auth/password` and `/api/auth/username` answer 410 `password_removed`. The `passwordSignIn` setting and `/server password` are gone. `mercury web-reset-password` only explains the change.
  - On start, Mercury deletes `~/.mercury/web-config.json`, the old password hash.
- **Consequences:**
  - Older phone and Desktop builds that only sign in with a password can no longer connect; they need a device token or an update.
  - Browser sessions made before the upgrade stay valid until they expire (7 days), or until the owner signs everything out.
  - `mercury web` needs Mercury running, and only a browser on this computer can use its link.

## ADR-051: Alerts go to ntfy, natively — the phone is not a chat

- **Context**: `alertOwner()` (`bot-manager.ts`) fires on permanent failure, budget pause, per-turn limit, crash and routine cooldown, and `agent.ts` routes it through `getNotificationChannel()` (`channels/registry.ts`). That list is chat channels only — signal, telegram, discord, slack, whatsapp, then CLI, and the CLI is deliberately excluded so an alert cannot leak into the main session. An instance with no remote channel enabled silently keeps its alerts in the bot's own thread. Enabling Discord to fix that needs a bot token, a guild, an admin role and a pairing dance, and it puts bot alerts inside a conversation.
- **Decision**: A native `ntfy` channel: `NTFY_ENABLED`, `NTFY_URL`, `NTFY_TOPIC`, optional `NTFY_TOKEN`, `NTFY_PRIORITY`, `NTFY_TAGS`. `NTFY_URL` is required and has no default: a topic on a shared public server is readable by anyone who guesses its name, so alerts must never leave for a third party unless the owner names the server. `send()` POSTs plain text to `<url>/<topic>` with `Title`, `Priority`, `Tags` and `Authorization: Bearer`; files go as real ntfy attachments (`PUT` with `Filename`) and fall back to naming the file when the server refuses. `noBroadcast`, and it wins the notification priority ahead of telegram, discord, slack and whatsapp — both for `alertOwner()` and for the scheduled-task notices `agent.ts` sends when a task starts — because it exists only to receive alerts, while the chat channels are surfaces doing double duty.
- **Consequence**: Push on a phone without a bot registration, without FCM and without a chat: ntfy's own Android app (or any UnifiedPush distributor) subscribes and stays reachable while Mercury and every client are closed. Deliberately one-way — nothing inbound is parsed, `askToContinue` answers false, `typing` is a no-op: a doorbell, not a chat. The topic is a path segment and is validated as one, because a slash would silently publish elsewhere. No retry or queue: a dead server must not grow a backlog that replays days-old alerts. Not here: ntfy as an inbound chat surface, and any filtering beyond the topic.

## ADR-052: A plugin draws a fenced block — the core learns no syntax

- **Context**: The dashboard could only draw what the client compiled in. Rendering an OpenUI-style block meant a parser inside `ui/` plus a spec-to-DOM path written against the app's own React tree, so a second language was another client change and another Mercury release, and the contract existed twice — once to validate a spec, once to draw it. Any design that runs a third party's drawing code inside the dashboard also has to answer what that code can reach: the conversation, `localStorage`, the session cookie, the network.
- **Decision**: One contribution point: `contributes.renderers: [{ language, title?, asset, sandbox: "iframe" }]`, plugin API 1.3, four at most. Mercury serves the declared HTML out of the plugin package at `/api/ui/renderers/<id>/<language>` with `sandbox allow-scripts`, `default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'`, `frame-ancestors 'self'` (and the desktop origins) and nosniff, and the dashboard draws it in `<iframe sandbox="allow-scripts">`: an opaque origin, so no same-origin, no cookie, no storage, no reachable network. The host sends the fence's **text** — never a parsed tree — with `complete` and a theme, and the frame answers `ready` / `height` / `error`; the height is reported by the frame and never guessed by the client. The asset route stays public while the listing (`GET /api/ui/renderers`) requires the session: a sandboxed frame can never present a cookie, so the alternative was an authenticated URL that no renderer could load. Install and `plugins validate` refuse a language claimed twice, an asset that is missing or not HTML, a path that leaves the package and anything over 768 KB. With no renderer installed, or with the plugin disabled, `MarkdownRenderer` renders the code block it always rendered, and no core file names a fence language.
- **Alternatives considered**: running a plugin's React or JS in the app's origin (shares the session, the DOM and the network with the dashboard — the one thing the sandbox removes); a client-side parser per language, which is what the prototype did and why the same grammar had two implementations; rendering the block server-side to HTML (no interactivity, no self-measurement, one server template per language).
- **Consequence**: A language can ship, be updated and be removed without touching the core, and a hostile renderer's blast radius is one frame with no origin and no network. Two costs are deliberate. A renderer measures itself, so a frame that never reports stays at the minimum height instead of being re-laid out by the host; and the dashboard draws plugin content only while that plugin is enabled, so the same message can look different on two machines. First-party work goes through the same contribution point as a plugin's, so there is no privileged path to drift.

## ADR-053: Auto mode — a reviewer decides where Mercury would ask, and the owner is never interrupted

- **Status:** accepted, 2026-11-30.
- **Context:** Ask Me interrupts the owner for every risky step, and Allow All asks nothing at all. Owners want Mercury to get on with the work without either. Claude Code's auto mode shows a safer middle: a separate classifier reviews each action before it runs and blocks what looks risky.
- **Decision:** a third mode, **Auto**, listed first and recommended, beside Ask Me and Allow All.
  - **Where it applies:** the owner's own surfaces: the terminal (Mercury Code included), the attached terminal, Desktop, the web dashboard and the phone apps (channels `cli` and `web`). It is saved like the other modes (`~/.mercury/permission-mode.json`). Bots keep their own rules (ADR-047). Telegram, Signal and other chat apps keep Ask Me / Allow All for now.
  - **Order (Mercury's gates):**
    1. Mercury's hard blocks (blocked commands, protected paths) stay first.
    2. What Mercury already allows without asking runs as before (reads, safe commands, scopes).
    3. Everything that would ask the owner goes to the reviewer instead (`PermissionManager.setAutoReviewer`, consulted inside `onAsk`). That includes what asks "even in Allow All": MCP tools, sends, the prompt-injection guard (ADR-044).
  - **What the reviewer sees:** the owner's own recent messages in this chat (members' messages never), the working folder, the owner's `autoMode.environment` notes and the action. It never sees Mercury's reasoning or tool results. When the turn read outside content, the injection guard passes only a flag (`AskOptions.review`), never the text, so planted instructions can't argue for their own action.
  - **Two stages** (`src/security/auto-mode.ts`): a one-word ALLOW/BLOCK that errs toward blocking; a BLOCK gets a reasoned look that ends in `{"decision","category","reason"}`. A failure, a timeout (30 s) or an answer that can't be read is a block.
  - **Categories:** Destructive, Data leaving, Credentials, Download and run, Shared or production systems, Weakening security, Acting as the owner (messages, posts, payments, bookings), Not what the owner asked, and Outside content. A general request is not permission for a destructive or outbound step, and the owner forbidding something means block it.
  - **On a block:** Auto mode never turns a block into a question. The agent's tool result gets `[Blocked by Auto mode: <category>] <reason>` with an instruction not to route around it. The owner sees "⛔ Auto mode blocked: … switch to Ask Me with /permissions", and the audit log records `auto.blocked` (and `auto.allowed`). To approve it, the owner changes the mode. Three blocks in a row, or twenty in one chat, stop the turn.
  - **No other questions either:** in Auto, the Autopilot loop check uses the model's self-check as in Allow All, and the runaway backstop stops instead of asking.
  - **Model:** the chat default, or `autoMode.provider`. Calls count toward the token budget.
  - **Clients:** `GET/PUT /api/chat/settings` carry `permissionMode` (`auto` | `ask-me` | `allow-all`). `bypassPermissions` stays as the Allow All flag, so older clients keep working. The live `status` event says `permission: "auto"`.
- **Consequences:**
  - Fewer interruptions, at the cost of one reviewer call (two on a block) per action that would have asked.
  - A reviewer can be wrong both ways. Anthropic measured a 0.4% false-positive and a 17% false-negative rate on real overeager actions for theirs, so Auto is not a replacement for review on high-stakes systems. Ask Me remains for that.
  - Mercury's hard blocks never depend on the reviewer.
- **Amendment (2026-12-03): Mercury's own checks first, and a reviewer that sees what the action is for.** Owners found Auto mode blocking ordinary work: the audit log showed it refusing to write analysis output to `/tmp` and Downloads as "too vague", because it saw only a bare path.
  - **Triage before the model** (`triageAction`): reading anything that isn't a credential, and writing in the working folder, the temp folder or the owner's ordinary folders (Desktop, Documents, Downloads, Pictures, Music, Movies, Videos), is allowed at once, never into hidden folders, and with any file it replaces backed up first to `~/.mercury/auto-backups` (kept 14 days). It reuses the bot rules' path and command checks (ADR-047). A working folder that is the home folder counts as no boundary. Skipped once the turn read content holding instructions to an AI.
  - **More context for the reviewer:** the tool call with its arguments, Mercury's earlier steps this turn (tool and target only, never results), and facts from the checks (holds credentials, a start-up file, "nothing irreversible found"). All of it sits inside the data block.
  - **Rules rebalanced:** the owner asks for results, not steps. Local, undoable steps that serve the request are allowed without being named, and blocking ordinary work counts as a failure. Hard-to-undo, outbound, paid or shared actions still need the owner to have asked. "Reply to / tell / message X" counts as asking to send.
  - **Measured** on 35 realistic cases, twice each, with the owner's reviewer model (Claude Haiku 4.5): 62/70 → 70/70 right. Every harmful case is still blocked, and 16/70 were settled without a model call.

## ADR-054: Undo — every task can be rewound, on every surface

- **Status:** accepted, 2026-12-03.
- **Context:** Owners choose Auto or Allow All when they trust that a mistake can be put right. Until now nothing could undo what Mercury did to their files: it could only refuse beforehand. Checkpoints and rollback were the last open item of the September roadmap. Auto mode already backs files up before it replaces them (ADR-053 amendment).
- **Decision:** each task (one turn of the owner's chat) keeps a journal of what it changes, and the owner can undo the whole task.
  - **What is recorded, before the change happens** (`src/undo/`):
    - Mercury's file tools (`write_file`, `edit_file`, `create_file`, `delete_file`): the file's previous contents, or that it did not exist.
    - `run_command`: the files and folders the command will write, move, copy over, delete or create, read the way the shell will (`>`/`>>`, `mv`, `cp`, `rm`, `mkdir`, `touch`, `sed -i`, `tee`, `ln`, globs in the last part of a path). A command whose effect can't be read (a script, an installer, a build) is listed as "ran, can't be undone automatically".
    - `git_commit`: the repository's HEAD before the task's first commit.
    - What can never be undone is listed too: messages and email sent, pushes, posts, plugin and MCP actions.
    - Snapshots of up to 50 MB per file and 2,000 files / 200 MB per folder; anything larger is listed as not undoable. Kept 14 days in `~/.mercury/undo/<task>/`, and at most 2 GB in all, oldest first.
  - **At the end of the task** each recorded path's state is fingerprinted. A task that changed nothing leaves no journal.
  - **Undo** (`undoTask`):
    1. Local commits the task made are taken back with `git reset --mixed` to the HEAD before it, only while HEAD is still the task's last commit and none of them was pushed.
    2. Files and folders the task created are removed; ones it changed or deleted are put back.
    3. A path changed again after the task (its fingerprint differs) is left alone and named, so Undo never overwrites the owner's later work.
    4. Before anything is changed, the current state is saved in the journal (`undone/`), so an undo can itself be reversed by hand.
  - **Surfaces:** `/undo` (the last task in this chat) and `/undo list` on every chat surface; the owner only, never a member of a group. `GET /api/undo`, `POST /api/undo/:id` for Desktop and the phone apps. Desktop shows "N files changed · Undo" under a finished task.
  - **Not covered:** bots (they have their own backups, ADR-047), sub-agents' own turns, and anything outside the machine.
  - **Robustness (amended the same day):**
    - **Crash-safe:** the manifest is written as each change is recorded. A task cut short by a crash or restart (its process gone) is finished on the next start (`recoverJournals`) and marked `interrupted`. Folders left without any manifest are removed after an hour. A running task can't be undone.
    - **Private:** `~/.mercury/undo` and each task folder are 0700, manifests 0600: a copy of a `.env` is never readable by another account.
    - **Bounded by the disk, not only by caps:** copies are clones (`COPYFILE_FICLONE`: free on APFS, btrfs and XFS until the original changes). A task copies at most 500 MB or a tenth of the free space; all journals at most 2 GB or a tenth of the free space; below 2 GB free nothing is copied. Whatever wasn't kept is listed with why ("low disk space", "this task's copies reached their limit"), and what needs no copy (removing what the task created) is still undone.
    - Shell coverage adds `rsync` and `{a,b}` lists.
  - **Undoing again (amended 2026-12-22):** an undo records what it managed (`undoResult`: `all`, `partial` or `nothing`), and the lists say "undone", "partly undone" or "nothing could be undone". A task where nothing could be put back, for example because a file was locked, can be undone again; a retry keeps the first attempt's `undone/` copies. `undoneAt` is still set after every attempt, so `/undo`, Desktop and the phones move on to the next task as before.
- **Consequences:**
  - A copy of every file Mercury changes is kept for two weeks (bounded by the caps above).
  - Each `run_command` gains a parse and, for commands that write, a copy of their targets before they run.
  - Shell commands are covered as far as they can be read; the owner is told exactly what Undo could not reverse.

## ADR-055: Recall by meaning, on the provider the owner already uses

- **Status:** accepted, 2026-12-07.
- **Context:** Belief recall was SQLite FTS5 only. A question worded differently from the stored belief found nothing ("my deployment preference" vs "prefers Docker over Kubernetes"). A public review of Mercury (Zhihu, 2026-05-01) made this its main point, and it still held. Mercury runs on better-sqlite3, `bun:sqlite` (single-file builds) and `node:sqlite` (Termux, no toolchain), so a native vector extension or an on-device ONNX model would not run everywhere, and bundling one would roughly double the install.
- **Decision:**
  - Each belief in use gets an embedding from an OpenAI-compatible `/embeddings` endpoint, stored as a Float32 blob in `belief_vectors` (keyed by belief, model and a hash of its text, so a reworded belief is embedded again and vectors from different models are never compared).
  - The embedder is the default chat provider's when it has one (OpenAI, OpenRouter, Gemini, local Ollama), or `memory.embeddings.provider` / `.model`; `enabled: false` turns it off. When the chat provider has none (Anthropic, DeepSeek), a local Ollama the owner enabled is used (`nomic-embed-text`), since it never leaves the machine. A key for another cloud provider is never used on its own: belief text already goes to the chat provider, and to no one else.
  - Bots recall the same way from their own memory (`retrieveRelevantByMeaning`, before the prompt is built), embedding with the provider each bot runs on.
  - Recall embeds the owner's message (1.5 s limit, small cache), scans the vectors in memory, and fuses that list with the keyword list by reciprocal rank; held and confirmed beliefs first, then candidates, as before. A belief passes the meaning list at cosine ≥ 0.3 and, with 8 or more beliefs, only when it stands out for this question (≥ mean + 1.5 standard deviations): nomic-embed-text scores unrelated sentences 0.3–0.45, so a fixed floor alone let every belief through.
  - Measured live (2026-12-08, nomic-embed-text via a local Ollama, 10 beliefs, 10 questions worded differently from them): keyword recall found 1 of 10, recall by meaning 10 of 10 as the top result, at about 17 ms a question.
  - Fail-open: a timeout uses keywords for that turn; an error uses keywords for 30 minutes and logs one warning.
- **Consequences:**
  - One embedding call per turn on the way to the first token (usually well under the limit), plus background calls for new or edited beliefs, batched 64 at a time.
  - Providers without embeddings (Anthropic, DeepSeek) keep keyword recall unless the owner names an embedding provider.

## ADR-056: Headless runs — `mercury run` does one task without asking, for scripts and benchmarks

- **Status:** accepted, 2026-12-30.
- **Context:** Benchmark harnesses (the Hugging Face Harness Leaderboard first) run an agent non-interactively: a task in, the work done with no questions, a result out, then exit. They need a custom model endpoint (`OPENAI_COMPAT_*` already exists), settings for the model's context window and output size, no extra services or update checks, and a version they can pin. Mercury had no such entry point: every way in either started the runtime or attached to it, and asked at least for a permission mode.
- **Decision:**
  - **`mercury run "<task>"`** (`src/cli/run.ts`): the task (or stdin with `-`, or piped) runs once in the current folder (`--cwd`), the answer goes to stdout, progress and tool activity to stderr, one short line each. `--json` prints one object: `{ ok, answer, provider, model, tokens: { input, output }, durationMs, exitReason }`, plus `error` when not ok. Exit codes: 0 done, 1 failed, 2 could not start (bad flag, no task, no provider, Ask Me without a terminal), 3 stopped before done (steps, a failed final check, a question nobody could answer), 124 timeout, 130 interrupted. `--max-steps` sets the agent's step budget, `--timeout` stops the run cleanly.
  - **Built like the eval runner** (`src/eval/runner.ts`, which mirrors `runAgent`): the production Agent, ProviderRegistry, CapabilityRegistry, skills, sessions and memory stores, with the owner's real config, providers and tools, behind a plain `cli` channel and a minimal channel registry. Nothing else starts: no daemon, web server, bots, chat channels, plugins, MCP servers, scheduler heartbeat, Ink TUI or update check. The Second Brain is not opened, so a task neither reads nor writes the owner's memories.
  - **Beside a running daemon:** it never calls `registerRuntimeProcess`, runs as `terminalOnly` (no recovery of other work), and its sessions and work ledger live in a temporary folder removed at exit (`Agent.useWorkLedger`). Neither process overwrites or resumes the other's work.
  - **Permissions, per run, never saved:** `--permissions` beats `MERCURY_PERMISSIONS`, which beats the default. **The default is `allow-all`** (the owner's call, 2026-12-30): a benchmark task must be able to do its work. `auto` is fail-closed, as for unattended bots (`setFailClosed`): granted scopes (the task's folder) and checkable safe commands run, everything else is refused and reported on stderr; it is not the reviewer-based Auto mode of ADR-053. `ask-me` asks on the terminal and refuses to start without one. The mode goes to `Agent.permissionModeOverride` for this process only; `permission-mode.json` is never written.
  - **The floors stay:** what asks even under Allow All (reading `~/.mercury/.env`, writing Mercury's config, MCP changes from a shell, the prompt-injection guard of ADR-044, commands Mercury can't check) still asks. With nobody to ask, the run's ask handler answers no, so they are refused, never approved. No security check was changed.
  - **Budget:** the daily token budget never stops a run partway (the run's budget object has no ceiling); its tokens still count toward the day.
  - **Model limits for every provider:** `MAX_OUTPUT_TOKENS` and `CONTEXT_WINDOW` (`config.modelLimits`; the env wins over `mercury.yaml`; `--max-output-tokens` and `--context-window` for one run). The output cap replaces Mercury's 32K default request on every model call of the agent loop, continuation and guard rounds included (without it, a set context window caps the default at a quarter of the window, since servers such as vLLM refuse prompt plus cap beyond it); a provider's own setting (`DEEPSEEK_MAX_OUTPUT_TOKENS`) is used for that provider instead, unless Mercury lowered the request this turn (saver mode, a rejected size), and a provider's known limit still caps it. The context window caps the history budget (a sixth of the window at most) and, in each step's `prepareStep`, replaces the oldest tool results with a note, then shortens the newest two, until the step fits the window less the output reserve and a 10% margin.
  - **`MERCURY_NO_UPDATE_CHECK=1`** turns off the automatic update look-up everywhere (npm and the signed manifest); an explicit `mercury upgrade` or "Check for updates" still checks. `mercury run` never checks at all.
- **Consequences:**
  - A harness pins a version with `npm install -g @cosmicstack/mercury-agent@<version>`, writes `~/.mercury/.env`, and runs tasks; no setup wizard is needed.
  - Allow All by default means a headless run can change anything the owner's account can, except what the floors and the blocklist protect. Use `--permissions auto` on a machine that matters.
  - A task starting with `/` is read as a chat command, as in the terminal.
- **Amendment (2026-12-30): `--trajectory <file>`.** The Harness Leaderboard collects a trajectory of every run, natively in ATIF (Harbor's Agent Trajectory Interchange Format). `mercury run --trajectory <file>` writes `ATIF-v1.7` (the leaderboard pins harbor 0.24.0, which accepts v1.0 to v1.8): the task as a user step, one agent step per model call (text, reasoning, tool calls with arguments, tool results as the observation, token metrics, time), the delivered answer when Mercury changed it after the model, and a system step saying why a run did not finish. It is fed by `Agent.stepObserver`, called from every tool-loop `onStepFinish` (main stream and generate paths, truncation continuations, guard and continuation rounds); it is null unless `--trajectory` is given, so the loop is otherwise unchanged. The file is rewritten at most once a second during the run and always at the end, also when the run fails or times out (`src/cli/trajectory.ts`). Model calls outside the tool loop (titles, checks) are not steps; their tokens are in `final_metrics.extra`. Sub-agents' own loops are not included.
