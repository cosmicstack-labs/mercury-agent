---
slug: claude-code-vs-codex-vs-cursor-vs-mercury-code
title: "Claude Code, Codex, Cursor or Mercury Code? Compared"
description: "Claude Code vs Codex vs Cursor (now Grok Build) vs Mercury Code: where each runs, which models, price, sandboxing, licence and CLI or IDE, from official docs."
authors: [mercury-eng]
tags: [engineering, ai-agents, ai-agent-comparison]
image: ./cover.jpg
keywords: [claude code vs codex, claude code vs cursor, codex vs cursor, ai coding agent comparison, best ai coding agent 2027, claude code alternative, open source coding agent, cursor grok build, mercury code, codex cli sandbox, claude code pricing, ai coding agent sandbox]
draft: false
---

Claude Code, Codex, Cursor and Mercury Code are all AI coding agents that read your repository, edit files and run commands. They differ in where they run, which models they can use, what you pay, how they contain the commands they run, and whether you can read the source. This comparison covers those five points from each product's official docs, checked on 25 December 2026. One finding changes the question itself: Cursor's homepage now says "Cursor is now Grok Build".

Mercury Code is our product, so we are biased. We did not run a benchmark and we did not test the other three, so this post makes no claim about which agent writes better code or finishes more tasks. Every claim about another product links to its source, and the Sources section lists them all.

{/* truncate */}

## Claude Code vs Codex vs Cursor vs Mercury Code at a glance

| | Claude Code | Codex | Cursor (now Grok Build) | Mercury Code |
|---|---|---|---|---|
| Maker | Anthropic | OpenAI | Now part of SpaceX | Cosmic Stack (us) |
| Where it runs | Terminal, VS Code, JetBrains, desktop app, web | ChatGPT desktop app, CLI, IDE extension, web | Desktop app, CLI, cloud agents | Terminal workspace and browser workspace, on your machine |
| Models | Claude; Bedrock, Google Cloud and Microsoft Foundry for CLI and IDEs | OpenAI models | Grok, Anthropic, OpenAI, Gemini and open-weight models | Any provider Mercury supports, including local Ollama |
| Entry price | Claude Pro, $20 a month | ChatGPT Plus, $20 a month (Free and Go get limited desktop access) | Free tier with limited agent requests; Plus $8 a month | Free; you pay your model provider |
| Command sandbox | OS sandbox on macOS, Linux, WSL2; off until you turn it on | OS sandbox on macOS, Linux and native Windows; `workspace-write` by default | A sandbox is documented; platform details not checked | No OS sandbox; approval modes, blocklist, folder scopes |
| Licence | Proprietary ("All rights reserved") | CLI is Apache-2.0 | Not checked | MIT |

## Where each agent runs

**Claude Code** runs in the terminal, as VS Code and JetBrains extensions, in a desktop app and on the web at claude.ai/code, according to Anthropic's [overview](https://code.claude.com/docs/en/overview). The overview says each surface "connects to the same underlying Claude Code engine". The [setup page](https://code.claude.com/docs/en/setup) lists macOS 13+, Windows 10 1809+, Ubuntu 20.04+, Debian 10+ and Alpine 3.19+.

**Codex** comes as the ChatGPT desktop app, a CLI and an IDE extension, per OpenAI's [Windows page](https://learn.chatgpt.com/docs/windows/windows-sandbox). OpenAI's [pricing page](https://learn.chatgpt.com/docs/pricing) also lists Codex on the web and on iOS for Plus. The [GitHub repository](https://github.com/openai/codex) describes the CLI as "a coding agent from OpenAI that runs locally on your computer".

**Cursor** is in transition. The [Cursor homepage](https://cursor.com/) shows the banner "Cursor is now Grok Build", and its [blog](https://cursor.com/blog) carries the post "Cursor is now a part of SpaceX" (14 August 2026). `cursor.com/pricing` and the CLI docs now redirect to grok.com and docs.grok.com. The [Grok Build product page](https://grok.com/product/build) says it runs "on macOS, Linux and Windows", offers a desktop app and a CLI, and adds cloud agents where "Every agent gets a machine of its own". The [download page](https://cursor.com/download) still offers the desktop app for all three systems.

**Mercury Code** is the coding side of Mercury, which runs as a process on your own computer or server. You work in it two ways, both described in the [coding workspace docs](/docs/integrations/coding-workspace): a keyboard-driven workspace inside the terminal (`/code workspace`, or `/ws open <path>`) and a Web Workspace IDE in the dashboard at `http://127.0.0.1:6174/workspace`. Both use the same tools and Git operations. A hosted option exists through a third party, described on our [cloud instance page](/docs/getting-started/platforms/cloud-instance). We did not check that provider's terms for this post.

## Models

**Claude Code** uses Claude models. Most surfaces need a Claude subscription or an Anthropic Console account, and the overview says the terminal CLI, VS Code and JetBrains "also support third-party providers": the setup page names Amazon Bedrock, Google Cloud's Agent Platform and Microsoft Foundry. Those still serve Claude models.

**Codex** uses OpenAI models. The pricing page lists GPT-6.3 Astra, GPT-6.2 Sol and GPT-6 Luna with estimated message ranges per five hours on Plus. You can also sign in with an API key, billed at standard API rates.

**Grok Build** lists the widest catalogue of the hosted three: "Grok, Anthropic, OpenAI, and open weight models", with Gemini, Kimi, DeepSeek and Qwen named, and an "Auto" setting that routes each request. [Grok pricing](https://grok.com/pricing) says "Third-party models in Grok Build are billed separately" on Premium and above.

**Mercury Code** uses whatever model Mercury is set up with. The supported list in the [README](https://github.com/cosmicstack-labs/mercury-agent#readme) and the [provider docs](/docs/reference/provider-fallback) includes Anthropic, OpenAI, DeepSeek, Grok, Amazon Bedrock, OpenRouter, Ollama Cloud, local Ollama, LM Studio, Rapid-MLX and any OpenAI-compatible server. You can also sign in with a ChatGPT Plus or Pro subscription or a GitHub Copilot subscription instead of an API key. If one provider fails, Mercury falls back to the next one you configured.

## Price

These are the cheapest plans that include each agent, from the official pricing pages on 25 December 2026:

| Agent | Free option | First paid plan | Higher plans |
|---|---|---|---|
| Claude Code | None; the free Claude plan does not include it | Pro: $20 a month, or $17 billed annually | Max $100, Ultra $200 a month |
| Codex | Free and Go: limited access in the desktop app | Plus: $20 a month | Pro from $100 a month |
| Grok Build | Free: "limited Grok Build agent requests" | Plus: $8 a month | Premium $30, Super $100, Ultra $200 |
| Mercury Code | Free (MIT) | None | None; model costs are your provider's |

Mercury Code being free does not make it free to run. You pay for tokens from your provider, or for electricity and hardware if you run a local model. We cover that in [the cheapest way to run a personal AI agent](/blog/cheapest-way-to-run-a-personal-ai-agent).

## Permissions and sandboxing

This is where the four differ most.

**Claude Code** checks permission rules and a permission mode before running a command, including an auto mode that approves commands without asking. Separately, its [Bash sandbox](https://code.claude.com/docs/en/sandboxing) uses the operating system to limit writes to the project folder and a temp folder, and asks before a command reaches a host you have not allowed. It runs on macOS, Linux and WSL2, not on native Windows, and "Sandboxing is off until you turn it on". Anthropic's own warning: "Bash sandboxing isn't a security boundary." Its built-in Read, Edit and Write tools are governed by permissions, not by the sandbox.

**Codex** has three sandbox modes, according to OpenAI's [sandboxing page](https://learn.chatgpt.com/docs/sandboxing): `read-only`, `workspace-write` ("the default low-friction mode for local work") and `danger-full-access`. It uses Seatbelt on macOS, `bubblewrap` on Linux and WSL2, and a native sandbox on Windows. Of the four, it is the only one where we found docs describing an OS-level sandbox on native Windows.

**Grok Build** says its sandbox "runs terminal commands in a restricted environment that blocks unauthorized file access and network activity", and that a Run Mode decides when commands run, when it asks, and when commands enter the sandbox ([terminal docs](https://docs.grok.com/build/agents-window/agent/tools/terminal)). We did not check which platforms the sandbox supports.

**Mercury Code** has no OS-level sandbox. It uses Mercury's [permission modes](/docs/reference/permissions):

- **Auto**: a separate reviewer model reads your own messages and the proposed action, never content Mercury read from the web or files, and allows or blocks it.
- **Ask Me**: Mercury asks before risky actions. This is the default.
- **Allow All**: everything is approved except blocked commands and the checks that always ask. It stays on until you change it.

Under all three, a blocklist refuses commands such as `rm -rf /` in every mode, and Mercury reads the command the way the shell will before matching it, so `bash -c 'rm -rf /'` is caught too. Simple read-only commands run without a shell from pinned system folders, so what was checked is what runs. A command Mercury cannot read before it runs, such as `curl … | sh`, always asks, even under Allow All ([1.5.7 release notes](/docs/releases/1.5.7)). Mercury 1.5.7 also added `/undo`, which puts back the files a task changed and takes back its local commits. Our view is that per-action approval and undo are a different trade-off from a sandbox, not a replacement for one. If you need containment, run any of these agents in a container or VM. We explain our reasoning in [least-privilege agent permissions](/blog/agent-permissions-least-privilege) and [undo for every task](/blog/undo-every-task).

## Open source or not

- **Claude Code**: the licence file in Anthropic's repository reads "© Anthropic PBC. All rights reserved", with use subject to Anthropic's Commercial Terms. The repository holds plugins, examples and the changelog. Not open source.
- **Codex CLI**: Apache-2.0 on GitHub. The ChatGPT desktop app is a separate product, and we did not check its licence.
- **Grok Build**: we found no source repository or licence on the pages we checked.
- **Mercury Code**: MIT, in the [Mercury repository](https://github.com/cosmicstack-labs/mercury-agent). You can read the exact rule that stops Mercury from calling a coding task done before it has run a build or test after the last edit: `src/core/execute-guard.ts`.

## How Mercury Code works differently

Mercury Code has three modes: Plan (explore and propose, no code), Execute (work through an approved plan) and Auto (plan and build in one flow). If Mercury changed files, it must run the project's build, tests or type checks after the last edit before it can say the task is done, and a turn that runs out of steps counts as paused. `/code init` writes an `AGENTS.md` with build and test commands it confirmed by reading the repo, and `/code agent <task>` hands a piece of work to a background sub-agent. [What is Mercury Code](/blog/what-is-mercury-code) covers each of these, and [AI coding's bottleneck is verification](/blog/ai-coding-verification-bottleneck) explains why we built it around checks.

What Mercury Code does not have, compared with the others: no VS Code or JetBrains extension, no cloud agents from us, and no OS sandbox.

## FAQ

### Is Cursor the same as Grok Build now?

Cursor's homepage says "Cursor is now Grok Build", its blog says SpaceX acquired Cursor on 14 August 2026, and cursor.com's pricing and CLI docs redirect to Grok pages. The desktop download is still offered at cursor.com/download.

### Is Claude Code open source?

No. The licence file in its GitHub repository reserves all rights and points to Anthropic's Commercial Terms. The Codex CLI is Apache-2.0 and Mercury is MIT.

### Can I use Claude Code or Codex for free?

Claude Code needs a paid Claude plan or a Console account. Codex has limited access on ChatGPT Free and Go in the desktop app, and the CLI comes with Plus at $20 a month.

### Which AI coding agent sandboxes commands on Windows?

Of these four, Codex is the only one where we found a documented native Windows sandbox. We did not check Grok Build's platform support. Claude Code supports sandboxing in WSL2. Mercury Code has no OS sandbox on any platform. See [best AI agents for Windows](/blog/best-ai-agents-for-windows) for more.

### Can Mercury Code use my ChatGPT subscription?

Yes. Mercury can sign in with ChatGPT Plus or Pro instead of an API key, set up through `mercury doctor`. Only models available on that endpoint work, as the [provider docs](/docs/reference/provider-fallback) explain.

## Sources

All checked on 25 December 2026.

**Claude Code**
- [Claude Code overview](https://code.claude.com/docs/en/overview) (Anthropic)
- [Advanced setup](https://code.claude.com/docs/en/setup) (Anthropic)
- [Bash sandboxing overview](https://code.claude.com/docs/en/sandboxing) (Anthropic)
- [Claude pricing](https://claude.com/pricing) (Anthropic)
- [Claude Code repository](https://github.com/anthropics/claude-code) and [licence file](https://github.com/anthropics/claude-code/blob/main/LICENSE.md)

**Codex**
- [Codex repository](https://github.com/openai/codex) (OpenAI)
- [Codex on Windows](https://learn.chatgpt.com/docs/windows/windows-sandbox) (OpenAI)
- [Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing) (OpenAI)
- [Codex pricing](https://learn.chatgpt.com/docs/pricing) (OpenAI)

**Cursor / Grok Build**
- [Cursor homepage](https://cursor.com/), [Cursor blog](https://cursor.com/blog), [Cursor download](https://cursor.com/download)
- [Grok Build product page](https://grok.com/product/build)
- [Grok Build TUI overview](https://docs.grok.com/build/overview)
- [Grok Build terminal tool](https://docs.grok.com/build/agents-window/agent/tools/terminal)
- [Grok pricing](https://grok.com/pricing)

**Mercury Code**
- [Coding workspace](/docs/integrations/coding-workspace)
- [Permissions](/docs/reference/permissions)
- [Providers and fallback](/docs/reference/provider-fallback)
- [Mercury 1.5.7 release notes](/docs/releases/1.5.7)
- [Cloud instance](/docs/getting-started/platforms/cloud-instance)
- [Mercury repository and README](https://github.com/cosmicstack-labs/mercury-agent)
- Source: `src/core/programming-mode.ts`, `src/core/execute-guard.ts`, `src/core/completion-verdict.ts`, `src/providers/provider-meta.ts`
