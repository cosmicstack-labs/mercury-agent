---
slug: what-is-mercury-code
title: "What Is Mercury Code? How Mercury Handles Coding Tasks"
description: "Mercury Code is Mercury Agent's coding environment. See how its workspace, planning, execution, verification, Git, sub-agents and Undo work together."
authors: [tashiriskhan]
tags: [engineering, product]
image: ./cover.jpg
keywords: [mercury code, mercury agent coding, mercury coding agent, mercury code workspace, ai coding agent verification]
date: 2026-12-21
---

Mercury Code is the coding side of Mercury Agent. You point it at a project folder, describe a change, and Mercury reads the code, plans the work, edits the files, runs the checks, and tells you what happened. For the rest of Mercury, see our [Mercury Agent features guide](/blog/mercury-agent-features).

The central idea is simple: Mercury Code is not mainly about generating code. It is about getting from a requested change to a verified result. For why that matters, read our post on [AI coding's bottleneck is verification](/blog/ai-coding-verification-bottleneck).

## Two ways to work on a repo

Mercury has two workspaces for the same project. Both use the same backend tools and Git operations.

- **Terminal workspace.** Type `/code workspace` in any Mercury chat to open the current directory, or `/ws open <path>` for a specific folder. It is a keyboard-driven IDE inside the terminal. Use `/chat` to go back to normal conversation.
- **Web Workspace IDE.** A graphical editor in the browser, with a file explorer, a multi-tab editor, a terminal and chat panel, and a Git panel.

Typing `/code` on its own shows the current programming mode. It does not open a workspace.

## Plan, Execute and Auto

Mercury Code has three working modes, plus Off to leave it:

- **Plan.** Mercury explores the code, explains options and presents a plan. It does not write code.
- **Execute.** Mercury works through an approved plan step by step, checking with builds and tests as it goes.
- **Auto.** Mercury plans and builds in one flow. It asks for confirmation only before large or consequential changes.

Switch with `/code plan`, `/code execute` or `/code auto`. `/code toggle` cycles through the modes in this order: Off, Auto, Plan, Execute, then back to Off. If you want to approve every step, use Plan, then Execute. If you want a finished change without babysitting it, stay in Auto.

## How a task runs

While Mercury works on a coding task, it follows a short contract:

1. **States the goal in one line**, and asks only when a wrong guess would change the design.
2. **Reads before writing.** It checks the existing files, the project manifest and the style already in use, and reuses what is there.
3. **Keeps a visible plan.** Each step is listed as pending, active or done.
4. **Acts, not announces.** A sentence like "I'll create the file" has to be followed by the tool call that creates it.

Use `/progress` to see live status for the current long task.

## Verification before "done"

This is the part that separates a finished task from a guess. If Mercury changed files, it must run the project's build, tests or type checks after the last edit before it can call the work done. If nothing has verified the changes, Mercury runs a check round before it reports back.

If a turn stops because Mercury ran out of steps while it was still working, that counts as a pause, not a completion. Mercury resumes the task instead of announcing that it is finished. Every coding task ends in one of three states: verified, paused, or clearly reported as blocked.

## Project notes with `/code init`

Run `/code init` in a repo and Mercury reads the manifests, build config, CI, test setup and directory layout. It then writes or refreshes an `AGENTS.md` file in the repo root, limited to facts it confirmed by reading files: build, test and lint commands, layout, conventions and entry points. If the file already exists, Mercury keeps accurate human edits and fixes stale commands. Later tasks start from those facts.

## Git

Inside a workspace you can inspect and change a repo without leaving Mercury. `/code diff` shows the working-tree changes against the last commit, so you can review them before you accept them. The workspace commands include `/ws status`, `/ws stage <file|all>` and `/ws commit <message>`.

Pushing and opening pull requests count as outbound actions. Mercury's safety rules handle them more strictly than local edits. See [agent permissions](/blog/agent-permissions-least-privilege) for how the approval rules work.

## Sub-agents and background work

For larger jobs, Mercury can hand a piece of work to a sub-agent. Use `/code agent <task>` to start one. You can limit how many run at once with `/agents set max <n>`.

Sub-agent work runs in the background, so you can keep using the workspace while it finishes. Use `/bg list` to see background tasks, `/bg current` to move the current task into the background, and `/bg cancel <id>` to stop one.

## Undo

From the next release (it is already in `main`), Mercury keeps a write-ahead journal for supported chat tasks, so the changes from that turn can be undone as one unit with `/undo`. Background work outside a chat turn does not record a task journal, so it cannot be undone that way. Read [Undo for every task](/blog/undo-every-task) for how the journal works.

## When to use which mode

- **Small fixes and new features in a known repo:** Auto.
- **Unfamiliar code or a risky refactor:** Plan first, then Execute.
- **Several independent pieces of work:** start in Auto, and use sub-agents for the separate parts.

Mercury Code is a tool for getting a change finished and checked. Review the diff before you push, as you would with any agent.

## Sources

- [Coding Workspace (IDE Mode)](https://mercuryagent.sh/docs/integrations/coding-workspace), for the terminal workspace and Web Workspace IDE.
- [In-chat commands](https://mercuryagent.sh/docs/cli-commands/in-chat-commands), for `/code` modes. This page lists only Plan, Execute and Off, so Auto and the `/code toggle` order above come from Mercury's source code.
- [Mercury Code 1.2.3 release notes](https://github.com/cosmicstack-labs/mercury-agent/releases/tag/v1.2.3), v1.2.3 ("Unstoppable Mercury"), which introduced the completion contract and AUTO mode.
- Mercury source code (`src/core/programming-mode.ts`, `src/core/execute-guard.ts`, `src/core/completion-verdict.ts`), for the verify-after-change rule, the bounded verification rounds, and the step-budget "paused" verdict.
- [Undo for every task](https://mercuryagent.sh/blog/undo-every-task).
- Internal links: [AI coding's bottleneck is verification](/blog/ai-coding-verification-bottleneck), [agent permissions](/blog/agent-permissions-least-privilege), [Undo for every task](/blog/undo-every-task).
