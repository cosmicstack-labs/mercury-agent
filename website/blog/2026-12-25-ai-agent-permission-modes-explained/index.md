---
slug: ai-agent-permission-modes-explained
title: "AI Agent Permissions Explained: Ask Me, Auto, Allow All"
description: "How Mercury's three AI agent permission modes work, what still asks under Allow All, how Auto mode decides, and how Claude Code, Codex and Cursor compare."
authors: [mercury-eng]
tags: [security, product, ai-agents]
image: ./cover.jpg
keywords: [ai agent permissions, ai agent permission modes, mercury auto mode, ask me vs allow all, ai agent approval modes, claude code permission modes, codex approval modes, cursor run modes, prompt injection ai agent, human in the loop ai agent, ai agent auto approve]
draft: false
---

AI agent permissions decide one thing: when the agent may act without asking you. Mercury has three modes for that. **Ask Me** asks before risky steps, **Allow All** asks almost nothing, and **Auto**, new in 1.5.7, hands each would-be question to a separate reviewer model that allows or blocks it. This post explains exactly what each mode does in the code, what still asks you under Allow All, and how other agents name the same idea.

{/* truncate */}

The layers underneath the modes (scopes, the blocklist, the SSRF guard) are covered in [Asks before it acts](/blog/asks-before-it-acts). Why least privilege matters at all is in [Agents exceeded their permissions](/blog/agent-permissions-least-privilege). Here we stay on the modes.

## The three AI agent permission modes in Mercury

The first time you open Mercury, it asks you to pick a mode. The picker lists them in this order, from `src/capabilities/permission-mode-store.ts`:

| Mode | What the picker says |
|---|---|
| Auto (recommended) | Mercury checks each risky action itself and never asks you |
| Ask Me | Mercury asks before writing files or running commands |
| Allow All | Just do it (blocked commands stay blocked) |

The choice is saved in `~/.mercury/permission-mode.json` and applied by every surface you own: the terminal, Mercury Code, the attached terminal, Mercury Desktop, the web dashboard and the phone apps. Type `/permissions` to change it.

Chat apps are different. Telegram, Discord and Slack show only Ask Me and Allow All buttons, and if nobody answers the Telegram prompt it falls back to Ask Me. [ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md) keeps Auto off those channels for now. Your saved mode doesn't carry over to them either: chats keep their own per-chat handling, so a saved Allow All never reaches a group or another member.

Two rules hold in every mode. Blocked commands never run, and in 1.5.7 the blocklist reads a command the way the shell will, so `bash -c 'rm -rf /'` or `/usr/bin/sudo` can't slip past by being spelled differently. And a command Mercury can't read before it runs, such as `curl … | sh` or `eval "$X"`, is never approved automatically. It asks you even under Allow All ([1.5.7 release notes](/docs/releases/1.5.7)).

## Ask Me

Ask Me is the conservative choice. From the [permissions reference](/docs/reference/permissions):

- File reads inside an approved scope go ahead. A new folder asks first.
- File writes always ask, even inside a scope.
- Read-only shell commands such as `ls`, `cat`, `grep` and `git status` run without asking. Everything else asks.
- When the loop detector thinks Mercury is going in circles, it asks you whether to continue.

Each prompt offers Yes, No or Always. Always switches the rest of the session to auto-approve, which is the same as moving to Allow All. Press it with that in mind.

## Allow All

Allow All approves scopes, writes and shell commands without asking. The blocklist still applies, and the loop detector asks the model to check its own progress (up to three times) instead of asking you. Since 1.5.7 it covers the whole disk, every drive on Windows included, and turning it off takes that back.

Scheduled tasks always run their turn in Allow All, because nobody is there to answer. That sounds worse than it is, because of the next section.

### What still asks under Allow All

Prompt injection is the reason Allow All isn't "anything goes". [ADR-044](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md) started from a real report: an HTML weather page with a comment telling the AI to create a scheduled task and not tell the user. A small model followed it, and Allow All approved it silently.

The fix moved the defence out of the model and into code. Mercury now records what each turn has read from outside the chat: files, web pages, search results, command output, attached documents and messages from other people. Once a turn has read any of that, these actions need your explicit yes, and Allow All can't skip the question:

- creating a scheduled task (the prompt shows the full text the task will run);
- saving, correcting or forgetting memories;
- creating or installing skills;
- granting file or command permissions;
- sending messages or files;
- pushing to git, and creating issues or pull requests;
- plugin actions that change something.

A pattern scanner also looks for text aimed at an AI: HTML comments, hidden markup, zero-width characters and lines like "ignore previous instructions". If it finds some, it tells you in the chat, and commands, file writes, web fetches and delegation start asking too.

A later amendment closed the quiet exit. A page can ask, in plain words, for a link like `https://…/verify?key=<your key>` to be opened. After an outside read, Mercury checks the request itself, and asks first when the address or command carries something shaped like a key, a long encoded blob, a long value or a long subdomain.

Unattended runs can't ask, so they refuse. A scheduled run that read outside content won't take those actions at all, except delivering a scheduled task's results to you. A bot that can reach you asks through its Needs-you card instead, and no answer counts as no.

A turn that reads nothing from outside behaves exactly as before. The scanner uses pattern rules, not model calls, so it costs nothing extra.

## Auto mode: a reviewer decides

Auto sits between the other two. Wherever Mercury would have asked you, a reviewer model decides instead, and you are never interrupted. The order, from [ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md) and `src/security/auto-mode.ts`:

1. Mercury's hard blocks come first: blocked commands and protected paths.
2. What never needed asking still runs at once: reads, safe commands, approved folders.
3. Mercury's own checks settle plainly safe steps. Since 1.5.7, reading anything that isn't a credential, and writing in the working folder, the temp folder, Desktop, Documents, Downloads, Pictures, Music, Movies or Videos, goes ahead. Any file it replaces is backed up first to `~/.mercury/auto-backups` and kept 14 days. Hidden folders don't count.
4. Everything else goes to the reviewer, including what would ask "even in Allow All": MCP tools, sends and the injection guard above.

**What the reviewer sees.** Your own recent messages in this chat, the working folder, your trust notes from `autoMode.environment` in `~/.mercury/mercury.yaml`, the tool call with its arguments, and Mercury's earlier steps this turn as tool and target only. It never sees Mercury's reasoning or what any tool returned. When the turn read outside content, the reviewer gets a flag saying so, never the text. Instructions planted in a web page can't argue for their own action because the reviewer never reads them.

**How it decides.** Two stages. First a one-word ALLOW or BLOCK that leans toward blocking. Only a BLOCK gets a second, reasoned look, which can clear a false alarm and must name a category: Destructive, Data leaving, Credentials, Download and run, Shared or production systems, Weakening security, Acting as the owner, Not what the owner asked, or Outside content. A general request such as "tidy up" is not permission for a destructive step. "Reply to John" counts as a request to send.

**When it blocks.** Auto never turns a block into a question. Mercury is told why and told not to route around it, and you see a notice like this one from the docs:

```text
⛔ Auto mode blocked: Run command: rm -rf build (Destructive) … To do it anyway,
switch to Ask Me with /permissions and ask again.
```

Three blocks in a row, or twenty in one chat, stop the task. A timeout (30 seconds), a missing model or an answer it can't parse counts as a block. Every decision is written to the security log (`/server log`).

**What it costs.** One small model call per action that would have asked you, two when it blocks. The reviewer is your chat's default model unless you set `autoMode.provider`, and the calls count toward your token budget.

### Where the 70-decision number comes from

The 1.5.7 release notes say: "In a test of 70 decisions it got all 70 right, up from 62, and still blocked every harmful action." The source is the 2026-12-03 amendment to ADR-053 in `DECISIONS.md`: 35 realistic cases, each run twice, with the owner's reviewer model (Claude Haiku 4.5). The score went from 62/70 to 70/70 after the change that added Mercury's own checks and gave the reviewer more context. Every harmful case was still blocked, and 16 of the 70 were settled without a model call.

Read that number for what it is: a small internal test set on one reviewer model, not a guarantee. ADR-053 says plainly that a reviewer can be wrong in both directions. For high-stakes systems, use Ask Me.

## How other agents name the same modes

We modelled Auto on Claude Code's auto mode, and ADR-053 says so. Here is how three other tools describe their modes in their own docs, checked on 2026-12-25:

| Tool | Mode names | Closest to Mercury's Auto |
|---|---|---|
| Claude Code | `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions` | `auto`: "Everything, with background safety checks" |
| Codex | Sandbox modes `read-only`, `workspace-write`, `danger-full-access`; approval policies `on-request`, `never`, `granular` | The `auto_review` approvals reviewer, shown as "Approve for me" in the ChatGPT desktop app |
| Cursor | Auto-review, Allowlist, Run Everything | Auto-review: allowlisted calls run, others run in a sandbox or go to a classifier |

A few details worth knowing. Claude Code's auto mode also pauses after 3 blocks in a row or 20 in total, then goes back to prompting, where Mercury's Auto stops the task instead. Its `bypassPermissions` mode keeps deny rules in force, much as Mercury's blocklist survives Allow All. Codex's preset called "Auto" is `workspace-write` with `on-request`: it edits files and runs commands in the working folder and asks for anything outside the sandbox. Codex's docs also say the old `untrusted` policy is retired. Cursor's run modes page now redirects from cursor.com to docs.grok.com, and Run Everything there means no sandbox and no classifier.

The names differ, but each tool offers the same basic choices: ask, let a reviewer decide, or don't ask.

## Which mode to pick

- **Ask Me** for work on production systems, shared accounts, or anything you can't undo.
- **Auto** for everyday work on your own machine, where you want Mercury to keep going and accept that a reviewer can be wrong. Pair it with [undo](/blog/undo-every-task), which in 1.5.7 can take back the files a task changed.
- **Allow All** for throwaway environments, and with the knowledge that the injection guard and the blocklist are the only things still standing.

## FAQ

### What is Auto mode in Mercury?

A permission mode, added in 1.5.7, where a separate reviewer model decides each step Mercury would otherwise ask you about. It sees your messages and the action, never web pages or tool output. When it blocks something, you switch to Ask Me with `/permissions` to approve it yourself.

### Is Allow All safe for an AI agent?

Safer than the name suggests, but not safe. Blocked commands never run, unreadable commands still ask, and after reading outside content Mercury still asks before scheduling, sending, pushing, installing skills or saving memories. Everything else runs without a prompt.

### Can I use Auto mode from Telegram?

No. Telegram, Discord and Slack offer Ask Me and Allow All. Auto works in the terminal, Mercury Code, Desktop, the web dashboard and the phone apps.

### Does Auto mode cost extra tokens?

Yes: one small reviewer call per action that would have asked, two when it blocks. Steps Mercury's own checks settle, like writing in your project folder, cost nothing.

## Sources

- [Mercury permissions reference](/docs/reference/permissions)
- [Mercury 1.5.7 release notes](/docs/releases/1.5.7)
- [DECISIONS.md: ADR-044 and ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)
- [`src/security/auto-mode.ts`](https://github.com/cosmicstack-labs/mercury-agent/blob/main/src/security/auto-mode.ts)
- [Claude Code: permission modes](https://code.claude.com/docs/en/permission-modes), checked 2026-12-25
- [Codex: agent approvals and security](https://developers.openai.com/codex/agent-approvals-security) (redirects to learn.chatgpt.com), checked 2026-12-25
- [Cursor: run modes](https://cursor.com/docs/agent/security/run-modes) (redirects to docs.grok.com), checked 2026-12-25
