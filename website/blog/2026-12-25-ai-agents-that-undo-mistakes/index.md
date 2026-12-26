---
slug: ai-agents-that-undo-mistakes
title: "Which AI Agents Let You Undo Their Mistakes?"
description: "AI agent undo compared from official docs: Claude Code, Cursor, Codex, Cline, Windsurf, Copilot CLI and Mercury. What each rolls back and what it can't."
authors: [mercury-eng]
tags: [security, ai-agents, ai-agent-comparison]
image: ./cover.jpg
keywords: [ai agent undo, ai agent checkpoints, undo ai agent changes, claude code rewind, claude code checkpoints, cursor restore checkpoint, cline checkpoints, windsurf revert, copilot cli rewind, codex undo, agent rollback, mercury undo]
draft: false
---

Most AI agents that edit files now have some form of undo, but they differ a lot in what they can roll back. We read the official docs for six agents and compared them with Mercury's Undo, which shipped in 1.5.7. Mercury is our product, so we're biased; for the others we quote only their own documentation and did not test them. The short version: almost every agent rolls back edits made with its own file tools, and almost none reliably undoes what a shell command did. That gap is where the real differences are.

{/* truncate */}

## How we checked

We fetched each product's documentation on 25 December 2026. Links are inline and listed under Sources. Where a page didn't say something, the table says "not documented". Mercury facts come from [ADR-054 in DECISIONS.md](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md), the [1.5.7 release notes](/docs/releases/1.5.7), the [CLI reference](/docs/cli-commands/cli-commands) and `src/undo/`. We also ran Mercury's Undo test file on this branch (results below).

Two oddities from fetching. Windsurf's docs URL now redirects to Devin's docs, where the page calls the product "Devin Desktop" and Cascade its legacy agent. Cursor's checkpoint docs URL redirected to `docs.grok.com`, to a page titled for Grok Build's Agent that links to `cursor.com/agents`. We report what those pages say and flag the redirect, because we can't tell you more about the relationship than the URLs do.

## AI agent undo compared

| Agent | Command or button | What it restores | Shell command changes | Retention |
|---|---|---|---|---|
| Claude Code | `/rewind` (alias `/undo`), Esc twice | Code, conversation or both, per prompt | Only for files its edit tools already touched | Last 100 checkpoints; snapshots swept after about 30 days by default |
| Cursor (docs now at Grok Build) | Restore Checkpoint | Files only; messages stay | Not documented | Stored locally, apart from Git |
| OpenAI Codex | None documented | `/fork` branches the chat; doesn't revert files | Not applicable | Not applicable |
| Cline | Restore Files, Restore Task Only, Restore Files & Task | Files, messages or both | Checkpoint after each tool use, including commands; whether a restore reverses a command's side effects is not documented | Shadow Git repo, persists across sessions |
| Windsurf / Devin Desktop (Cascade) | Revert at a step; named checkpoints | All code changes back to that step | Not documented | Not documented; "Reverts are currently irreversible" |
| GitHub Copilot CLI | `/undo` (alias `/rewind`), Esc twice | Conversation only, or conversation and files | Not documented | 10 MB per file, 500 files per turn |
| Mercury | `/undo`, `mercury undo <id>`, Desktop and phone buttons | Files, folders and local Git commits, per task | Commands it can parse (`mv`, `cp`, `rm`, `mkdir`, `>`, `sed -i`, `rsync`...) | 14 days, 2 GB cap |

## Claude Code

Anthropic's [checkpointing docs](https://code.claude.com/docs/en/checkpointing) describe a checkpoint for every prompt that starts a turn. `/rewind` or its alias `/undo`, or Esc twice on an empty prompt, opens a menu. You can restore code and conversation, only the conversation, or only the code, and you can summarize from a point to free context. Checkpoints survive resuming a session. Claude Code keeps file snapshots for the 100 most recent checkpoints, and a retention sweep deletes a session's snapshots about 30 days after it last saved one, adjustable with `cleanupPeriodDays`.

The limitations section is specific. A file that only Bash commands changed "isn't tracked and stays as it is." Edits by most subagents aren't restored. Restoring code can discard changes you or another session made to a file after the checkpoint, so the docs tell you to commit or copy it first. Symlinked and hard-linked paths are skipped. And checkpoints are "not a replacement for version control."

## Cursor

Cursor's checkpoint URL redirected on 25 December 2026 to [Grok Build's Agent page](https://docs.grok.com/build/agents-window/agent/overview). That page says "Checkpoints save snapshots of your codebase during an Agent session", created automatically before significant changes. You restore from the chat timeline or the Restore Checkpoint button. "Restoring a checkpoint reverts files only; it does not remove messages from the conversation." Checkpoints are stored locally, apart from Git: "Only use them for undoing Agent changes; use Git for permanent version control." It doesn't say how terminal commands are handled.

## OpenAI Codex

We found no undo or checkpoint command in the [Codex CLI command reference](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli). The nearest features are `/fork`, which branches the session "to explore a new approach without losing the current transcript", and Esc twice to edit the previous message and fork from there. Neither reverts files. If your Codex workflow needs rollback, plan on Git.

## Cline

Cline's [checkpoints page](https://docs.cline.bot/features/checkpoints) describes a shadow Git repository separate from your project's history. "After each tool use (file edits, commands, etc.), Cline commits the current state of your files to this shadow repo." Checkpoints capture files Git doesn't track and persist across editor sessions. Each one has Compare, which opens a diff, and three restore options: Restore Files, Restore Task Only and Restore Files & Task. They're on by default. The docs warn that on large repositories they can use significant storage and slow Cline down. They don't say whether restoring undoes everything a command did outside the tracked files.

## Windsurf and Devin Desktop

The [Cascade page](https://docs.devin.ai/desktop/cascade/cascade) says "You have the ability to revert changes that Cascade has made", which rolls back all code changes to a chosen step. You can also "create a named snapshot/checkpoint of the current state of your project from within the conversation" and return to it later. A warning box adds: "Reverts are currently irreversible, so be careful!" Named checkpoints are a nice touch: you mark a known-good state before a risky step, instead of hunting through steps afterwards.

## GitHub Copilot CLI

GitHub's [rollback guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/roll-back-changes) uses `/undo` or `/rewind`, or Esc twice when Copilot is idle. You choose "Conversation only" or "Conversation + files". It works in folders that aren't Git repositories. Files over 10 MB aren't captured, at most 500 files per turn are, and files you edited since Copilot's last write are skipped so your changes aren't overwritten. "Rewinding cannot be undone." The page doesn't cover shell command side effects or pushed commits.

## Mercury

Mercury's Undo is per task, where a task is one turn of your chat. Before a change happens, `src/undo/` records the previous state:

- **File tools.** `write_file`, `edit_file`, `create_file` and `delete_file` record the old contents, or that the file didn't exist.
- **Shell commands.** `run_command` reads the command the way the shell will and records what it will write, move, copy over, delete or create: redirects, `mv`, `cp`, `rm`, `mkdir`, `touch`, `sed -i`, `tee`, `ln`, `rsync`, globs and `{a,b}` lists. A command it can't read into, such as a script, an installer or a build, is listed as "ran, can't be undone automatically".
- **Git.** `git_commit` records HEAD before the task's first commit. Undo takes local commits back with `git reset --mixed`, only while HEAD is still the task's last commit and none was pushed.
- **What can't be undone.** Sent messages and email, pushes, posts, plugin and MCP actions are listed, so you know.

Undo removes what the task created, puts back what it changed or deleted, and leaves alone any path you changed after the task, naming it instead. It saves the current state first, so an undo can be reversed by hand. You trigger it with `/undo` in any chat, `mercury undo list` and `mercury undo <task-id>` in a terminal, or the "Undo changes" button in Desktop and the phone apps.

The limits are in `src/undo/journal.ts`: 50 MB per file, 2,000 files or 200 MB per folder, 500 MB or a tenth of free space per task, 2 GB or a tenth of free space in total, and nothing copied below 2 GB free. Journals are kept 14 days in `~/.mercury/undo/`, with folders at mode 0700 and manifests at 0600. A task cut short by a crash is finished on the next start and can still be undone. ADR-054 lists what it doesn't cover: bots (they have their own backups), sub-agents' own turns, and anything outside the machine.

We wrote the long version, with benchmarks, in [Undo for every task](/blog/undo-every-task).

### What we ran

```bash
npx vitest run src/undo/undo.test.ts
```

```text
 Test Files  1 passed (1)
      Tests  27 passed (27)
```

The 27 cases include putting back a changed, created and deleted file; never overwriting a file changed after the task; undoing `mkdir -p` and `mv` with a glob; undoing a redirect, `sed -i` and `rm`; taking back a local commit while keeping a pushed one; recovering after a crash; and copying nothing when the disk is nearly full. This tests the logic against a temporary folder. It's not a substitute for using it on your own files, and we didn't measure anything new for this post.

## What the comparison shows

Shell commands are the dividing line. Claude Code and Cursor document that their rollback covers their own edit tools, and Claude Code says outright that a file only Bash changed stays as it is. Cline snapshots after commands too, through its shadow repo. Mercury parses the command before it runs and lists what it couldn't parse. Nobody in this list can recall a message that was sent or a commit that was pushed, and only Mercury and Copilot CLI document skipping files you changed afterwards. Whatever you use, commit before a large agent task. For where undo fits among other safety checks, see our [AI agent security checklist](/blog/ai-agent-security-checklist).

## FAQ

**Does Claude Code have undo?**
Yes. `/rewind`, its alias `/undo`, or Esc twice restores code, conversation or both to an earlier prompt. Changes made only by Bash commands aren't tracked.

**Can AI agent checkpoints replace Git?**
No. Claude Code, Cursor's linked docs and Cline all say to keep using version control, and none of them can undo a push.

**Does OpenAI Codex have checkpoints?**
Its CLI command reference lists no undo or checkpoint command as of 25 December 2026. `/fork` branches the chat without reverting files.

**Can Mercury undo a shell command?**
When it can read what the command will change, such as `mv`, `rm`, `cp`, redirects or `sed -i`, yes. Scripts and installers are listed as not undoable.

## Sources

All pages checked on 25 December 2026.

- [Claude Code: Checkpointing](https://code.claude.com/docs/en/checkpointing) (Anthropic)
- [Grok Build: Agent overview](https://docs.grok.com/build/agents-window/agent/overview), reached by redirect from `cursor.com/docs/agent/chat/checkpoints`
- [Codex CLI commands](https://learn.chatgpt.com/docs/developer-commands.md?surface=cli) (OpenAI)
- [Cline: Checkpoints](https://docs.cline.bot/features/checkpoints)
- [Cline: Auto Approve](https://docs.cline.bot/features/auto-approve)
- [Cascade](https://docs.devin.ai/desktop/cascade/cascade), reached by redirect from `docs.windsurf.com/windsurf/cascade/cascade`
- [Rolling back changes in a GitHub Copilot CLI session](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/roll-back-changes) (GitHub)
- Mercury: [ADR-054 in DECISIONS.md](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md), [1.5.7 release notes](/docs/releases/1.5.7), [CLI commands](/docs/cli-commands/cli-commands), `src/undo/journal.ts`, `src/undo/undo.ts`, `src/undo/undo.test.ts`
