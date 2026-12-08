---
slug: undo-every-task
title: "Mercury can now take it back: Undo for every task"
description: "How Mercury journals every file, folder and commit a task touches before it changes them, rewinds the whole task in one step, and what our benchmarks found."
authors: [salman]
tags: [engineering, security, product]
image: ./cover.jpg
keywords: [ai agent undo, agent rollback, write-ahead journal, apfs clonefile, agent safety, mercury agent undo, autonomous agent checkpoints]
draft: false
---

Every task Mercury runs can now be undone in one step. Before Mercury changes a file, a folder or a git branch, it writes down what was there. When the task ends, Desktop and the phone apps show "3 files changed · Undo changes" under it, the Apple Watch has an Undo button, and `/undo` works in every chat. One click puts the edited files back, removes what the task created and takes back its local commits. A file you touched after the task is never overwritten.

It's on `main` now and ships in the next release. This post is the long version: the journal format, how we read a shell command before it runs, the order Undo works in, how it survives a crash, and the numbers. Benchmarking it also turned up two bugs in our own code, so those are in here too.

{/* truncate */}

## Why Undo came before more autonomy

Auto mode ([ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)) stops interrupting you: where Mercury would ask, a separate reviewer model decides instead. People pick Auto, or Allow All, when they trust that a mistake can be put right. Until now Mercury's safety was all up front: refuse the dangerous thing, ask before the risky thing. Nothing could put your files back after the fact. Checkpoints and rollback were the last open item on the roadmap we set in September.

The design is in [ADR-054](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md). The unit of undo is the **task**: one turn of your chat, from your message to Mercury's last reply. A task that edits twelve files, runs four shell commands and makes a commit is undone as one thing. You don't pick through steps.

## A write-ahead journal per task

Each turn claims its own journal when it starts (`beginTaskJournal`). The claim is scoped to the turn, so two chats running at once never write into each other's journals, and bots and background work, which run outside a turn, record nothing.

The rule that makes the whole thing work: **record before the change, never after.** Mercury's file tools, `run_command` and `git_commit` all call into the journal before they touch anything.

```mermaid
sequenceDiagram
  participant You
  participant Turn as Task (one turn)
  participant J as Journal
  participant Disk
  You->>Turn: "Tidy my Downloads folder"
  Turn->>J: beginTaskJournal()
  Turn->>J: recordBeforeChange(path)
  J->>Disk: clone the file into ~/.mercury/undo/<task>/files/
  J->>Disk: write manifest.json (atomic rename)
  Turn->>Disk: the actual write, move or delete
  Turn->>J: finishTaskJournal()
  J->>Disk: fingerprint every recorded path, seal the manifest
  Turn-->>You: "12 files changed · Undo changes"
```

What gets recorded:

| Source | What the journal keeps |
|---|---|
| `write_file`, `edit_file`, `create_file`, `delete_file` | The previous contents and permission bits, or "this didn't exist" |
| `run_command` | Every file and folder the command will write, move over, delete or create, read before it runs (next section) |
| `git_commit` | The repository's `HEAD` before the task's first commit there |
| Messages, email, pushes, posts, plugin and MCP actions | A note saying it happened and can't be undone |

Two rules keep the journal small and correct. Only the **first** record of a path counts, because that is its state before the task. And a path inside a folder that's already recorded is covered by that folder, so `rm -rf build` followed by edits inside `build/` keeps one snapshot, not hundreds.

## Reading a shell command before it runs

File tools are easy: they know their path. Shell commands are the hard part, because Mercury has to know what `mv ~/Downloads/*.pdf ~/Downloads/PDFs/` will touch *before* the shell expands it. `src/undo/shell-targets.ts` reads a command the way the shell will: quotes, `~` and `$HOME`, `cd` between segments, `{a,b}` lists, and globs in the last part of a path, matched against the real folder.

It understands redirects (`>`, `>>`, `2>`, `&>`), `mv`, `cp`, `rm`, `mkdir`, `touch`, `sed -i`, `tee`, `ln` and `rsync`. Programs that only read (`ls`, `grep`, `jq` and 105 others) are skipped. Project runners such as `npm`, `cargo` and `pytest` are treated as touching only their own build output. Anything it can't read, such as a script or an installer, is listed as "ran, can't be undone automatically", so Undo never claims more than it can do.

Parsing has to be cheap, because it runs on every command. Median of 200 runs per command, on an M2:

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta horizontal
  title "Time to read what a command will change (microseconds)"
  x-axis ["mkdir -p + mv *.pdf", "cp -r src backup/{a,b}", "rsync -a src/ /tmp/m/", "echo > status.txt", "sed -i config.yaml", "rm -rf build dist", "cat | grep", "npm run build"]
  y-axis "µs" 0 --> 90
  bar [79.2, 14.5, 11.7, 9.4, 8.1, 6.2, 4.9, 2.8]
```

The glob case is the slowest because it lists the folder: `mv Downloads/*.pdf` resolved to 20 files plus the target folder, 21 paths, in 79 µs. Everything else is under 15 µs, against commands that take milliseconds to start.

## Never overwrite later work

The dangerous version of Undo is one that puts back a file you edited by hand after the task. So when a task finishes, the journal fingerprints every path it recorded:

- a file: SHA-256 of its contents (size and modification time above 50 MB);
- a folder: a hash over every entry's relative path, size and modification time;
- a symlink: its target;
- `missing`, when the task deleted it.

At undo time each path is fingerprinted again. If it doesn't match, the path is left alone and named, with the reason:

```ts title="src/undo/undo.ts"
/** Why a recorded path can't be put back, or null when it can. */
function blocker(e: PathEntry): string | null {
  if (e.tooBig) return e.notKept ?? 'too large to have kept a copy';
  if (e.after !== undefined && fingerprint(e.path) !== e.after) return 'changed again after the task';
  return null;
}
```

Fingerprinting is the task's closing cost, so we measured it too: 0.03 ms for a 4 KB file, 0.55 ms for 1 MB, 4.4 ms for 8 MB and 18.5 ms for 32 MB. That is about 1.7 GB/s, reading included.

## The order Undo works in

```mermaid
flowchart TD
  A[Undo task] --> B{Still running?}
  B -- yes --> X[Refuse: undo it once it has finished]
  B -- no --> C[Plan: fingerprint every path]
  C --> D[Changed since the task? Leave it, name it]
  C --> E[Git: HEAD still the task's last commit and nothing pushed?]
  E -- yes --> F["git reset --mixed to HEAD before the task"]
  E -- no --> G[Keep the commits, say why]
  C --> H[Copy the current state into undone/]
  H --> I[Put back changed and deleted paths, shallowest first]
  I --> J[Remove created paths, deepest first]
  J --> K[Report: put back, removed, left as is, can't be undone]
```

Three details matter:

1. **Commits go first, and only safely.** `git reset --mixed` moves `HEAD` back but leaves your working files, so the file restores that follow decide what the files contain. It runs only while `HEAD` is still the task's last commit and `git branch -r --contains` finds none of the task's commits on a remote. A pushed commit is never rewritten.
2. **Restores go shallowest first and removals deepest first.** A folder is rebuilt before the files inside it, and created files go before the folders that hold them.
3. **Undo can be undone by hand.** Before changing anything, the current state of every path goes into the task's `undone/` folder.

Each path is handled on its own. One failure is listed in the report and the rest goes ahead.

## Crash safety, privacy and the disk

The manifest is rewritten on every record with a write to a temp file and an atomic `rename`, so a crash leaves either the old manifest or the new one, never half of each. Each manifest stores the process ID that wrote it. On the next start, `recoverJournals` looks for unfinished manifests whose process is gone (`process.kill(pid, 0)`), seals them, and marks them `interrupted`. They can still be undone. A folder left with copies but no manifest, from a crash between the first copy and the first manifest write, is deleted after an hour.

The journal holds copies of your files, possibly a `.env`. `~/.mercury/undo` and every task folder are `0700` and every manifest is `0600`.

Undo must never be what fills your disk, so every copy is budgeted against free space:

```ts title="src/undo/journal.ts"
function taskBudget(free: number): number {
  return free < LOW_SPACE ? 0 : Math.min(TASK_BUDGET, free / 10);
}
```

With `TASK_BUDGET` at 500 MB and `LOW_SPACE` at 2 GB, a task copies at most 500 MB or a tenth of the free space, and nothing at all below 2 GB free. All journals together are capped at 2 GB or a tenth of the free space. They are kept 14 days and pruned oldest first. Single files over 50 MB and folders over 2,000 files or 200 MB are listed as not kept, with the reason. Removing what a task created needs no copy, so that part is still undone when the disk is full.

## What the benchmarks found

I wrote a throwaway harness that drives the real journal functions, with no mocks, on my M2 MacBook (APFS, macOS 26.4, Node 22.23). Each number is the median of 15 runs. It found two bugs in Undo itself and one in code Undo shares with the permission system.

### 1. Our "clones" were full copies on macOS

ADR-054 says snapshots are clones: on APFS, `clonefile` makes a new file that shares the original's blocks, in constant time and with no extra space until one side changes. We call `copyFileSync(src, dest, COPYFILE_FICLONE)`. The benchmark said otherwise:

| 64 MB file | Time | Disk used |
|---|---|---|
| `cp -c` (APFS `clonefile`) | 32 ms | 40 KB |
| Node `COPYFILE_FICLONE` | 389 ms | 66 MB |
| Node `COPYFILE_FICLONE_FORCE` | fails with `ENOSYS` | n/a |

libuv, the library under Node's file system calls, clones with `ioctl(FICLONE)` on Linux but has no `clonefile` path on macOS. `COPYFILE_FICLONE` means "clone if you can", so it quietly copied every byte, and the `_FORCE` variant confirms it can't. Every snapshot on a Mac was a full copy.

The fix calls the system's `cp -c` for files of 1 MB and up. Starting a process costs about 1.5 ms, and a byte copy beats that below roughly 1 MB, so small files keep the plain copy:

```ts title="src/undo/journal.ts"
export function cloneFile(src: string, dest: string, size?: number): void {
  if (process.platform === 'darwin') {
    let bytes = size;
    if (bytes === undefined) { try { bytes = statSync(src).size; } catch { bytes = 0; } }
    if (bytes >= CLONE_MIN_BYTES) {
      try {
        execFileSync('/bin/cp', ['-c', src, dest], { stdio: 'ignore', timeout: 30_000 });
        return;
      } catch { /* another volume, or no clone support: copy below */ }
    }
  }
  copyFileSync(src, dest, constants.COPYFILE_FICLONE);
}
```

The time for `recordBeforeChange` to keep a copy, before and after, on the same scale:

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta
  title "Before the fix: keeping a copy (ms, median of 15)"
  x-axis ["4 KB", "64 KB", "1 MB", "8 MB", "32 MB"]
  y-axis "ms" 0 --> 160
  bar [0.47, 1.02, 9.56, 75.3, 151.9]
```

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta
  title "After the fix: keeping a copy (ms, median of 15)"
  x-axis ["4 KB", "64 KB", "1 MB", "8 MB", "32 MB"]
  y-axis "ms" 0 --> 160
  bar [0.45, 0.65, 2.59, 2.69, 13.3]
```

| File | Before | After | Faster | Disk used for the copy |
|---|---|---|---|---|
| 1 MB | 9.6 ms | 2.6 ms | 3.7× | |
| 8 MB | 75.3 ms | 2.7 ms | 28× | |
| 32 MB | 151.9 ms | 13.3 ms | 11× | 33.8 MB before, 132 KB after |

The 32 MB "after" includes the manifest write and folder creation; `cp -c` on its own took 2.8 ms.

One honest caveat about space. A clone shares blocks only until the original changes. When Mercury then rewrites the whole file, the snapshot keeps the old blocks, which is the space a copy would have used anyway. So the clone always saves the **time**, and saves the **space** for files a task records but changes only partly, or not at all. The CHANGELOG used to say copies "take no extra space on a Mac". That was wrong twice over, and it now says what's true.

### 2. The tests depended on how full my disk was

My laptop had less than 2 GB free while I ran this, which is under `LOW_SPACE`, so Undo correctly kept no copies. The Undo test suite then failed 9 of its 17 tests, because the tests read the machine's real free space. The guard was right and the tests were wrong. The test helper now gives each task a fixed budget, and the low-space tests pass their own value.

### 3. `2>&1` was read as a command called `1`

The benchmark's redirect case, `echo done > status.txt 2>&1`, came back with one part Undo "couldn't read": a command named `1`. The segment splitter, which the permission checks share, split on every lone `&`, so it read `2>&1` as `2>` followed by a background job `1`, and `&>log` as `>log`. The splitter errs towards more checks rather than fewer, so this was never a way around a permission check, but the most common redirection in shell scripts produced a phantom command. An `&` next to `<` or `>` now stays inside its redirection, as bash reads it, and a lone `&` still splits:

```text
before: "npm test >out.log 2>&1"  ->  ["npm test >out.log 2>", "1"]
after:  "npm test >out.log 2>&1"  ->  ["npm test >out.log 2>&1"]
```

All three fixes are on one branch, with tests:

https://github.com/cosmicstack-labs/mercury-agent/compare/main...fix/undo-real-clones

## A cost that grows with the task

The end-to-end numbers show something we haven't fixed yet. A task that edits N small files, each recorded and then rewritten:

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta
  title "Journal cost per file vs files in the task (ms)"
  x-axis ["10 files", "100 files", "1,000 files"]
  y-axis "ms per file" 0 --> 3
  line [0.38, 0.53, 2.48]
```

The per-file cost rises because every record rewrites the whole manifest for crash safety, and the manifest grows with the task, so a task of N files does O(N²) bytes of manifest writes. At 1,000 files that is 2.5 s of journaling in a task that took 2.7 s. In the same run, undoing it took 3.7 ms for 10 files, 71 ms for 100 and 573 ms for 1,000 (one run each). Most tasks touch a handful of files, so this doesn't show up in normal use, but a "rename every photo in this folder" task does hit it. The fix is an append-only record log next to the manifest, replayed on recovery, which keeps each record O(1). It's next.

## Limits

- Bots aren't covered: they keep their own backups ([ADR-047](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). Sub-agents' own turns aren't covered either.
- Anything outside the machine is listed, never undone: a sent email stays sent, a pushed commit stays pushed.
- A command Mercury can't read into, such as `python3 tidy.py`, is listed by name. The files it changed aren't restored.
- On Windows every snapshot is a byte copy: Node doesn't clone files there.

You'll find `/undo` and `/undo list` in every chat once the next release is out. Desktop and the phone apps talk to `GET /api/undo/tasks` and `POST /api/undo/tasks/:id`. If Undo leaves something behind that it should have put back, open an issue with the task's report. It names every path and the reason for each.

https://github.com/cosmicstack-labs/mercury-agent
