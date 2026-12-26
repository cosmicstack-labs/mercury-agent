---
slug: best-open-source-self-hosted-ai-agents
title: "7 Best Open-Source AI Agents You Can Self-Host in 2027"
description: "Seven open-source AI agents you can self-host, each with its licence checked in the repo: where it runs, what it connects to, and the caveats in its own docs."
authors: [mercury-eng]
tags: [engineering, ai-agents, ai-agent-comparison, self-hosted-ai]
image: ./cover.jpg
keywords: [open source ai agents, self-hosted ai agent, best open source ai agents, self-host ai agent, open source ai assistant, openclaw alternative, hermes agent, goose ai agent, openhands self-hosted, letta code, open interpreter, mercury agent, mit licensed ai agent]
draft: false
---

These are seven open-source AI agents you can self-host going into 2027: Mercury, OpenClaw, Hermes Agent, goose, OpenHands, Letta Code and Open Interpreter. For each one we opened the LICENSE file in its GitHub repository, checked when the repo was last pushed to, and read its own README or docs for how you run it on hardware you control. Mercury is our product, so read this as a list from a biased author. We did not test the other six for this post. Everything we say about them comes from their own repos and docs, fetched on 25 December 2026.

{/* truncate */}

## How we picked and checked

An agent made the list only if all of these held on 25 December 2026:

- **The licence is an open-source licence**, read in the repo's LICENSE file, not taken from a badge or a summary.
- **You can run it yourself**, according to the project's own README or docs, without a paid cloud account.
- **The repo is active**: pushed to in December 2026, with a release in the second half of the year.

We checked activity with the GitHub API (`pushed_at` and the releases list). We don't quote star counts, because they change daily and say little about whether a project fits you.

One project we expected to include did not pass. AutoGPT's LICENSE file says everything inside its `autogpt_platform` folder is under the Polyform Shield License, and only the code outside it (the classic agent, Forge, the benchmark) is MIT. Polyform Shield is a source-available licence, not an open-source one, and the platform is the part people self-host today, so we left AutoGPT out.

## The seven at a glance

| Agent | Licence (LICENSE file) | Runs where | Latest activity we saw | Good fit |
|---|---|---|---|---|
| Mercury | MIT | Background process on your machine or server; desktop app | v1.5.7, 24 Dec 2026 | A personal agent that stays on and reaches you in chat |
| OpenClaw | MIT | A Gateway on your computer or server | 2026.12.20, released 24 Dec 2026 | A personal assistant across many chat apps |
| Hermes Agent | MIT | Laptop or server; six built-in terminal backends | v1.1.1, 24 Dec 2026 | An agent with scheduled jobs and many execution backends |
| goose | Apache-2.0 | Desktop app or CLI on macOS, Linux, Windows | v1.64.0, 17 Dec 2026 | A general agent you can also embed in your own app |
| OpenHands (Agent Canvas) | MIT | Locally, in Docker, on a VM or server | v1.60.0, 24 Dec 2026 | A self-hosted control center for coding agents |
| Letta Code | Apache-2.0 | Terminal UI on your machine, with a local backend | v0.34.121, 24 Dec 2026 | Stateful agents with long-term memory |
| Open Interpreter | Apache-2.0 | Terminal agent on macOS, Linux, Windows | 0.0.71, 7 Dec 2026 | A coding agent tuned for low-cost and open models |

## 1. Mercury

**What it is.** Mercury is an MIT-licensed AI agent from Cosmic Stack (the [LICENSE file](https://github.com/cosmicstack-labs/mercury-agent/blob/main/LICENSE) reads "MIT License, Copyright © 2026 Cosmic Stack"). It runs as one background process and you reach it from the terminal, a web dashboard, [Mercury Desktop](/docs/desktop/mercury-desktop) and chat channels such as [Telegram](/docs/integrations/telegram).

**How you self-host it.** Install the standalone binary with `curl -fsSL https://mercuryagent.sh/install.sh | sh`, or the npm package with `npm i -g @cosmicstack/mercury-agent`, which needs Node.js 22 or newer ([installation guide](/docs)). It runs on your laptop or on a server you manage.

**What stands out.** Mercury keeps a local memory it calls the [Second Brain](/docs/reference/second-brain), stored in SQLite on your machine. It supports many model providers, including [local Ollama, LM Studio and Rapid-MLX](/docs/reference/provider-fallback). It has a [permission system](/docs/reference/permissions) with Ask Me, Allow All and Auto modes. [Version 1.5.7](/docs/releases/1.5.7) added per-task undo, which puts back files a task edited or deleted.

**Caveats.** Mercury is young: 1.0.0 was tagged in April 2026. Its own docs say scheduled tasks always run in Allow All mode, so read the permissions page before you schedule anything that touches files.

## 2. OpenClaw

**What it is.** OpenClaw describes itself as "an open-source AI assistant that runs on your own computer" and talks to you through Discord, iMessage, Slack, Teams, Telegram, WhatsApp "and 20+ more" ([README](https://github.com/openclaw/openclaw)). Its LICENSE file is MIT, copyright the OpenClaw Foundation.

**How you self-host it.** The README gives a one-line installer for macOS, Linux and WSL2, a PowerShell installer for Windows, and an npm route. The [Gateway](https://docs.openclaw.ai/gateway) is the local control plane for sessions, tools and channels.

**What stands out.** Models and agent harnesses, including local models, are plugins you can swap. The README says state, memory and credentials live on your hardware.

**Caveats.** Two from its own README. First, "Tools run on the host for the main session unless you configure sandboxing." Second, the daily update check is on by default and records version and platform details. Read the [security guide](https://docs.openclaw.ai/gateway/security) and the [sandboxing guide](https://docs.openclaw.ai/gateway/sandboxing) before you connect a public channel.

## 3. Hermes Agent

**What it is.** Hermes Agent, from Nous Research, says it "remembers your preferences, searches past conversations, and turns complex tasks into reusable skills" ([README](https://github.com/NousResearch/hermes-agent)). GitHub's licence detector labels the repo "Other", but the LICENSE file itself is the MIT License, copyright 2025 Nous Research.

**How you self-host it.** One-line installers for Linux, macOS, WSL2 and native Windows, and a signed APT repository for Termux. The README says you can run it "on your laptop or a server".

**What stands out.** A built-in cron scheduler, subagents for parallel work, a gateway for Telegram, Discord, Slack, WhatsApp and Signal, and six built-in terminal backends: local, Docker, SSH, Modal, Daytona and Vercel Sandbox. It reached [v1.0.0 on 8 December 2026](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0).

**Caveats.** Hermes also offers Hermes Cloud machines and Nous Portal models, so check which parts of a feature assume a Nous account. Its docs say local models need at least 64,000 tokens of context for agent use with tools.

## 4. goose

**What it is.** goose is "a general-purpose agent for coding, research, writing, automation, and data analysis", with a desktop app and a CLI ([README](https://github.com/aaif-goose/goose)). Block donated it to the Agentic AI Foundation at the Linux Foundation, announced on the [goose blog on 7 April 2026](https://goose-docs.ai/blog/2026/04/07/goose-moves-to-aaif), and the repo moved from `block/goose` to `aaif-goose/goose`. The LICENSE file is Apache 2.0.

**How you self-host it.** Download the desktop app for macOS, Linux or Windows, or install the CLI with the script in the README. It runs on your machine; there is no server to stand up.

**What stands out.** It connects to tools through MCP, works with "over 85 providers", and can load local models inside goose itself without a separate model server. You can also run `goose acp` and use goose as the agent behind your own app.

**Caveats.** If you have an old clone, update its git remote to the new organization. The reusable Rust components (oi-kit) are labelled alpha in the README.

## 5. OpenHands (Agent Canvas)

**What it is.** The main OpenHands repo now ships Agent Canvas, "the self-hosted developer control center for coding agents and automations" ([README](https://github.com/OpenHands/OpenHands)). It runs the open-source OpenHands agent by default and can also drive Claude Code, Codex, Gemini CLI, Pi, OpenCode or any ACP agent. The LICENSE file is MIT.

**How you self-host it.** `npm install -g @openhands/agent-canvas` and then `agent-canvas`, or the Docker route with a sandbox. The README points to `docs/SELF_HOSTING.md` for running it on a server, "especially with respect to security hardening".

**What stands out.** Automations that run on a schedule or on webhook events and connect to Slack, GitHub, Linear and Notion. You can switch between local, remote and cloud backends from one interface.

**Caveats.** The README warns that the no-sandbox install "runs the agent-server directly on the machine you're installing on" and gives it full access to your filesystem. Use the Docker option unless you mean that.

## 6. Letta Code

**What it is.** Letta, formerly MemGPT, builds "stateful agents with memory that can learn and improve over time". Active development moved to [letta-code](https://github.com/letta-ai/letta-code), and the old `letta` repo now says its V1 API server is retired ([README](https://github.com/letta-ai/letta)). The letta-code LICENSE file is Apache 2.0.

**How you self-host it.** `npm install -g @letta-ai/letta-code`, then `letta`. Letta Cloud is the default backend; on first launch you can choose to proceed locally, or switch later with `letta backend local`.

**What stands out.** Memory is the point of the project. Letta Code agents can also reach you on Slack, Telegram and Discord, per the README.

**Caveats.** Letta Cloud and chat.letta.com are hosted options next to the self-hosted path, so check which one a doc page assumes. The [Letta models page](https://docs.letta.com/letta-code/models) says direct local providers such as Ollama work only for agents that run locally.

## 7. Open Interpreter

**What it is.** Open Interpreter has changed shape. Its README now says it is "a fork of OpenAI's Codex, with a focus on emulating the agent harness that gets the best performance out of low-cost models", and the repo description calls it a coding agent for open models ([README](https://github.com/openinterpreter/openinterpreter)). The LICENSE file is Apache 2.0.

**How you self-host it.** Install scripts for macOS, Linux and Windows, then type `i` or `interpreter`. It runs in your terminal.

**What stands out.** A `/harness` command switches between harness styles, and it speaks ACP and the Codex exec protocol, so editors and the Codex SDK can drive it.

**Caveats.** If you knew the older Python Open Interpreter, this is a different program. It is a coding agent, not a chat-app assistant like Mercury, OpenClaw or Hermes.

## Which one fits

- **A personal agent that stays on and answers in Telegram, Slack or Signal:** Mercury, OpenClaw or Hermes Agent.
- **The most chat channels and companion apps:** OpenClaw, after you set up sandboxing.
- **A desktop agent you can also embed in your own product:** goose.
- **A self-hosted place to run and automate several coding agents:** OpenHands Agent Canvas.
- **Long-term agent memory as the main feature:** Letta Code.
- **A terminal coding agent for open or cheap models:** Open Interpreter.

For more on the trade-offs, see our [nine-agent comparison](/blog/six-ai-agents-compared-for-real-work), [what a personal AI assistant is](/blog/what-is-a-personal-ai-assistant), and [least-privilege permissions for agents](/blog/agent-permissions-least-privilege).

## FAQ

**What is the best open-source AI agent to self-host?** It depends on the job. For a personal assistant in your chat apps, look at Mercury, OpenClaw and Hermes Agent. For coding, OpenHands Agent Canvas and Open Interpreter. For memory-heavy agents, Letta Code.

**Is AutoGPT open source?** Partly. Its LICENSE file puts the `autogpt_platform` folder under the Polyform Shield License, which is source-available, and the rest of the repo under MIT.

**Can I run these agents with local models only?** Most of them document local model support. We list the doc pages in our post on [AI agents that work with Ollama](/blog/ai-agents-that-work-with-ollama).

**Is a self-hosted agent safer than a cloud agent?** Your data stays on your hardware, but the agent also runs with your permissions. OpenClaw and OpenHands both warn that tools run on the host unless you set up a sandbox.

## Sources

All checked on 25 December 2026.

**Mercury**
- [Mercury repository and LICENSE](https://github.com/cosmicstack-labs/mercury-agent)
- [Installation](/docs), [Second Brain](/docs/reference/second-brain), [Providers](/docs/reference/provider-fallback), [Permissions](/docs/reference/permissions), [Release notes 1.5.7](/docs/releases/1.5.7)

**OpenClaw**
- [openclaw/openclaw README and LICENSE](https://github.com/openclaw/openclaw)
- [Gateway docs](https://docs.openclaw.ai/gateway), [Security](https://docs.openclaw.ai/gateway/security), [Sandboxing](https://docs.openclaw.ai/gateway/sandboxing)

**Hermes Agent**
- [NousResearch/hermes-agent README and LICENSE](https://github.com/NousResearch/hermes-agent)
- [Hermes Agent v1.0.0 release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0)
- [LLM and model providers](https://hermesagent.com/docs/integrations/providers)

**goose**
- [aaif-goose/goose README and LICENSE](https://github.com/aaif-goose/goose)
- [goose has a new home: the Agentic AI Foundation](https://goose-docs.ai/blog/2026/04/07/goose-moves-to-aaif)

**OpenHands**
- [OpenHands/OpenHands README and LICENSE](https://github.com/OpenHands/OpenHands)

**Letta**
- [letta-ai/letta-code repository and LICENSE](https://github.com/letta-ai/letta-code)
- [letta-ai/letta README](https://github.com/letta-ai/letta)
- [Letta models documentation](https://docs.letta.com/letta-code/models)

**Open Interpreter**
- [openinterpreter/openinterpreter README and LICENSE](https://github.com/openinterpreter/openinterpreter)

**Dropped**
- [AutoGPT LICENSE file](https://github.com/Significant-Gravitas/AutoGPT/blob/master/LICENSE)
