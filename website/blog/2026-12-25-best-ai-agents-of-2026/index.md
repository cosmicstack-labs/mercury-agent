---
slug: best-ai-agents-of-2026
title: "The Best AI Agents of 2026: A Year-End Review"
description: "What the major open-source AI agents shipped in 2026, each item dated and linked to its release notes, plus an honest look at Mercury's own year."
authors: [mercury-eng]
tags: [engineering, ai-agents, ai-agent-comparison, self-hosted-ai]
image: ./cover.jpg
keywords: [best ai agents 2026, ai agents 2026 review, ai agent year in review, open source ai agents 2026, hermes agent 1.0, openclaw foundation, goose agentic ai foundation, openhands agent canvas, mercury agent 2026, gemini agent for work, ai agent releases 2026]
draft: false
---

This is our year-end review of the best AI agents of 2026, built from release notes and official announcements rather than impressions. It covers Mercury, OpenClaw, Hermes Agent, goose, OpenHands, Letta and Open Interpreter, plus Google's Gemini agent for work, and every item has a date and a link to the project's own source. Mercury is our product, so we are biased, and we describe our own year with the same rules, including what went wrong. We did not test the other agents. Everything was checked on 25 December 2026.

{/* truncate */}

## How we built this

Each item below comes from one of three places: a GitHub release, a post on the project's own blog, or its README and repository history. Where a project's own sources give two different dates for the same thing, we say so. We left out anything we could only find in news coverage or social posts. We focused on agents you can run yourself, because that's the corner we know. The one closed product we include, Gemini agent for work, is there because Google's announcement has a clear date and scope.

## The year at a glance

| Date (2026) | Agent | What shipped | Source |
|---|---|---|---|
| 15 Feb | OpenClaw | OpenClaw Foundation formed | [A year of the claw](https://openclaw.ai/blog/a-year-of-the-claw) |
| 23 Feb | goose | v1.25.0 with an experimental macOS sandbox (since removed) and SLSA build provenance | [goose blog](https://goose-docs.ai/blog/2026/02/23/goose-v1-25-0) |
| 7 Apr | goose | Block donates goose to the Agentic AI Foundation | [goose blog](https://goose-docs.ai/blog/2026/04/07/goose-moves-to-aaif) |
| 8 Apr | goose | goose 2.0 beta: ACP server and a new TUI | [goose blog](https://goose-docs.ai/blog/2026/04/08/goose-acp-and-new-tui) |
| 23 Apr | Mercury | 1.0.0, the Second Brain | [CHANGELOG](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md) |
| 24 Apr | goose | Built-in local inference | [goose blog](https://goose-docs.ai/blog/2026/04/24/use-goose-with-built-in-local-inference) |
| 20 Jun | Open Interpreter | First 2026 release of the Rust rewrite, rust-v0.0.16 | [GitHub releases](https://github.com/openinterpreter/openinterpreter/releases/tag/rust-v0.0.16) |
| 6 Jul | OpenHands | 1.9.0 brings the Agent Canvas README into the main repo | [Release 1.9.0](https://github.com/OpenHands/OpenHands/releases/tag/1.9.0) |
| 8 Jul | OpenClaw | Announces it is a non-profit with a full-time team | [Introducing the OpenClaw Foundation](https://openclaw.ai/blog/introducing-openclaw-foundation) |
| 16 Aug | Letta | Legacy V1 server moved to an archive branch | [letta-ai/letta #3430](https://github.com/letta-ai/letta/pull/3430) |
| 3 Sep | OpenClaw | macOS installer; local models suggested on NVIDIA RTX PCs | [OpenClaw blog](https://openclaw.ai/blog/macos-installer-windows-local-ai) |
| 29 Sep | OpenClaw | OpenClaw Enterprise | [A year of the claw](https://openclaw.ai/blog/a-year-of-the-claw) |
| 6 Oct | Mercury | 1.3.0, Mercury Bots | [Release notes](/docs/releases/1.3.0) |
| 9 Oct | Gemini | Gemini agent for work announced | [Google Cloud blog](https://cloud.google.com/blog/products/ai-machine-learning/welcome-to-gemini-at-work-2026) |
| 13 Oct | Hermes Agent | v0.22.0, the Threshold Release | [Release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v0.22.0) |
| 23 Oct | Mercury | 1.4.0, plugins, WhatsApp and Optimus | [Release notes](/docs/releases/1.4.0) |
| 3 Nov | Mercury | 1.5.0, Mercury Desktop | [Release notes](/docs/releases/1.5.0) |
| 5 Nov | Hermes Agent | v0.23.0, the Hearth Release | [Release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.0) |
| 8 Dec | Hermes Agent | v1.0.0, the Olympus Release | [Release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0) |
| 23 Dec | Hermes Agent | v1.1.0, the Marquee Release | [Release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.0) |
| 24 Dec | Mercury | 1.5.7: undo, Auto mode, recall by meaning | [Release notes](/docs/releases/1.5.7) |

Mercury dates are the dates of the version tags in our repository.

## Hermes Agent: from 0.22 to 1.1 in ten weeks

Nous Research shipped four named releases in the last quarter. The [v0.22.0 notes](https://github.com/NousResearch/hermes-agent/releases/tag/v0.22.0) (release date 13 October) say a fresh desktop install opens on a guided setup chat running on a free trial model, so a newcomer can talk to Hermes before they own an API key. [v0.23.0](https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.0) (5 November) made the whole Desktop workspace open in a browser tab, served by your own gateway.

[v1.0.0](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0) (8 December) is the big one. Its highlights include a redesigned Desktop and Webapp, Hermes Cloud machines that appear on their own after you sign in, background start at login, subagents that can resume after a crash, and a rule that "a turn Hermes starts on its own" refuses merges, releases and pushes to `main`. [v1.1.0](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.0) (23 December) added video generation you can direct and a beta Python plugin SDK, `hermes_sdk`.

## OpenClaw: a foundation and an enterprise tier

OpenClaw's own [anniversary post](https://openclaw.ai/blog/a-year-of-the-claw), published 24 November, has a timeline that dates the first commit to 24 November 2025 and puts "OpenClaw Foundation" at 15 February. A separate post on 8 July, [Introducing the OpenClaw Foundation](https://openclaw.ai/blog/introducing-openclaw-foundation), says "OpenClaw is now a non-profit, with a full-time team, world-class partners." The two posts give different dates, so we list both rather than guess which one marks the formal start.

On 3 September OpenClaw [added a macOS installer](https://openclaw.ai/blog/macos-installer-windows-local-ai) and, on Windows PCs with NVIDIA RTX GPUs, onboarding that can "suggest optimized local models to run". OpenClaw Enterprise followed on 29 September, per the anniversary post. The same post says a Trail of Bits security audit took place in September.

## goose: a new home and a new architecture

goose had its busiest stretch in spring. [v1.25.0](https://goose-docs.ai/blog/2026/02/23/goose-v1-25-0) (23 February) brought an experimental macOS sandbox, since removed, MCP app UIs and SLSA build provenance. On 7 April [Block donated goose](https://goose-docs.ai/blog/2026/04/07/goose-moves-to-aaif) to the Agentic AI Foundation at the Linux Foundation, and the repository moved to `aaif-goose/goose`. A day later the [goose 2.0 beta post](https://goose-docs.ai/blog/2026/04/08/goose-acp-and-new-tui) described a rebuild around the Agent Client Protocol, a new TypeScript TUI, and a desktop rewrite in Tauri. On 24 April it added [built-in local inference](https://goose-docs.ai/blog/2026/04/24/use-goose-with-built-in-local-inference), running models in-process without Ollama.

## OpenHands, Letta and Open Interpreter: three projects that changed shape

**OpenHands** now leads its main repository with Agent Canvas, "the self-hosted developer control center for coding agents and automations", which can run OpenHands or third-party agents such as Claude Code and Codex ([README](https://github.com/OpenHands/OpenHands)). The README came over from the Agent Canvas repo in [release 1.9.0](https://github.com/OpenHands/OpenHands/releases/tag/1.9.0) on 6 July. We did not find a single launch announcement. The OpenHands blog's [August recap](https://www.openhands.dev/blog/new-in-agent-canvas-august-2026), published 2 September, covers eight Agent Canvas releases.

**Letta** moved active development to [letta-code](https://github.com/letta-ai/letta-code). The old `letta` repository's README says the V1 API server is retired, and the pull request that moved it to an `archive` branch, [#3430](https://github.com/letta-ai/letta/pull/3430), is dated 16 August.

**Open Interpreter** is now a Rust coding agent. Its README calls it "a fork of OpenAI's Codex", tuned for the harnesses that get the most out of low-cost models. The first 2026 release on GitHub in that line is [rust-v0.0.16](https://github.com/openinterpreter/openinterpreter/releases/tag/rust-v0.0.16), on 20 June.

## Gemini agent for work

Google's [announcement](https://cloud.google.com/blog/products/ai-machine-learning/welcome-to-gemini-at-work-2026) calls it "your new single, universal agent for work". The page we read is dated 9 October 2026; our November comparison cited 8 October, and we now use the date on the page. The post does not say whether it is generally available. Industry versions for financial services and legal are listed as in preview.

## Mercury's year, honestly

Mercury's whole public life fits inside 2026. The [CHANGELOG](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md) and tag dates give this sequence:

- **23 April, 1.0.0, Second Brain.** Persistent memory in SQLite with full-text search, stored on your machine. Today's version is described in [the Second Brain docs](/docs/reference/second-brain).
- **31 May, [1.1.11](/docs/releases/1.1.11).** Skills, Token Saver mode and standalone binaries.
- **18 June, [1.1.13](/docs/releases/1.1.13).** Discord, Slack and Signal channels.
- **6 October, [1.3.0](/docs/releases/1.3.0).** [Mercury Bots](/blog/mercury-bots), persistent persona bots with their own sandboxes and queues.
- **23 October, [1.4.0](/docs/releases/1.4.0).** A plugin system, WhatsApp chat and calls, and Optimus for desktop control.
- **3 November, [1.5.0](/docs/releases/1.5.0).** [Mercury Desktop](/blog/mercury-1-5) for macOS, Windows and Linux, MCP servers, and updates that roll back on their own.
- **17 November, [1.5.3](/docs/releases/1.5.3).** Phone apps and Google Workspace.
- **24 December, [1.5.7](/docs/releases/1.5.7).** [Undo for every task](/blog/undo-every-task), Auto mode that stops blocking ordinary work, recall by meaning, and sign-in without passwords.

What went badly. After 1.3.1 we shipped seven hotfix releases in two days, 1.3.2 to 1.3.8, all tagged 11 and 12 October. One fixed a first-run setup that exited at the mode menu, which we wrote up in [the wizard that quit at the menu](/blog/the-wizard-that-quit-at-the-menu). Another postmortem, [we were running Mercury twice](/blog/we-were-running-mercury-twice), covers a launcher that quietly started a second full copy of the agent. And 1.5.7 is a breaking change for some people: the release notes say older phone and Desktop builds that only sign in with a password can't connect until they are updated or given a device token.

## FAQ

**What were the best AI agents of 2026?** For open-source agents you run yourself, the busiest projects by release history were Hermes Agent, OpenClaw, goose and OpenHands. "Best" depends on the job; our [self-hosted agents list](/blog/best-open-source-self-hosted-ai-agents) maps them to use cases.

**Did Hermes Agent reach 1.0?** Yes. Hermes Agent v1.0.0, the Olympus Release, has a release date of 8 December 2026 in its release notes.

**Who owns goose now?** Block donated goose to the Agentic AI Foundation at the Linux Foundation, announced on 7 April 2026, and the repository is now `aaif-goose/goose`.

**Which 2026 agents support local models?** Most of those above. Our post on [AI agents that work with Ollama](/blog/ai-agents-that-work-with-ollama) quotes each project's own doc page.

## Sources

All checked on 25 December 2026.

**Mercury**
- [CHANGELOG.md](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md) and the repository's version tags
- Release notes: [1.1.11](/docs/releases/1.1.11), [1.1.13](/docs/releases/1.1.13), [1.3.0](/docs/releases/1.3.0), [1.4.0](/docs/releases/1.4.0), [1.5.0](/docs/releases/1.5.0), [1.5.3](/docs/releases/1.5.3), [1.5.7](/docs/releases/1.5.7)

**Hermes Agent**
- [v0.22.0](https://github.com/NousResearch/hermes-agent/releases/tag/v0.22.0), [v0.23.0](https://github.com/NousResearch/hermes-agent/releases/tag/v0.23.0), [v1.0.0](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0), [v1.1.0](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.0) release notes

**OpenClaw**
- [A year of the claw](https://openclaw.ai/blog/a-year-of-the-claw)
- [Introducing the OpenClaw Foundation](https://openclaw.ai/blog/introducing-openclaw-foundation)
- [macOS installer and Windows local AI](https://openclaw.ai/blog/macos-installer-windows-local-ai)

**goose**
- [goose v1.25.0](https://goose-docs.ai/blog/2026/02/23/goose-v1-25-0)
- [goose has a new home: the AAIF](https://goose-docs.ai/blog/2026/04/07/goose-moves-to-aaif)
- [goose 2.0 beta: new architecture and clients](https://goose-docs.ai/blog/2026/04/08/goose-acp-and-new-tui)
- [Built-in local inference](https://goose-docs.ai/blog/2026/04/24/use-goose-with-built-in-local-inference)

**OpenHands**
- [OpenHands README](https://github.com/OpenHands/OpenHands), [release 1.9.0](https://github.com/OpenHands/OpenHands/releases/tag/1.9.0)
- [OpenHands in August](https://www.openhands.dev/blog/new-in-agent-canvas-august-2026)

**Letta**
- [letta-ai/letta README](https://github.com/letta-ai/letta), [archive pull request #3430](https://github.com/letta-ai/letta/pull/3430), [letta-code](https://github.com/letta-ai/letta-code)

**Open Interpreter**
- [README](https://github.com/openinterpreter/openinterpreter), [rust-v0.0.16 release](https://github.com/openinterpreter/openinterpreter/releases/tag/rust-v0.0.16)

**Gemini agent for work**
- [Welcome to Gemini at Work (Google Cloud blog)](https://cloud.google.com/blog/products/ai-machine-learning/welcome-to-gemini-at-work-2026)
