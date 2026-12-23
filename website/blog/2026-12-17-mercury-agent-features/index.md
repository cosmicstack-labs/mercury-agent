---
slug: mercury-agent-features
title: "Mercury Agent Features: Everything You Can Do With Mercury"
description: "Explore Mercury Agent features including persistent memory, coding, scheduling, Bots, computer use, MCP, skills, remote access and multiple AI models."
authors: [mercury-eng]
tags: [product, ai-agents, self-hosted-ai]
image: ./cover.jpg
keywords: [Mercury Agent features, what can Mercury Agent do, Mercury AI agent features, Mercury AI agent, Mercury agent capabilities, Mercury coding agent, Mercury Code, self-hosted AI agent, personal AI agent, AI agent computer use]
date: 2026-12-21
---

Mercury Agent is an open source AI agent that runs on your own machine. It keeps a memory on your disk, works on your code and files, runs scheduled work, runs background bots, can use your computer through an optional plugin, and answers on the chat apps you already use. This page lists what it does, task by task. Each section links to the detailed post.

{/* truncate */}

## At a glance

| What you want to do | Mercury feature |
|---|---|
| Remember preferences and context | Second Brain |
| Work on a repository | Mercury Code |
| Run recurring or one-shot work | Scheduler and daemon |
| Delegate work | Bots and sub-agents |
| Control the desktop | Optimus (optional plugin) |
| Add external tools | MCP |
| Extend workflows | Skills and plugins |
| Chat remotely | Telegram, Discord, Slack, Signal |
| Use WhatsApp | Optional WhatsApp plugin |
| Reach your agent from outside your network | Mercury Cloud |
| Choose your model | Multiple providers, with fallback |

## Remember what matters

Mercury keeps a Second Brain: a local SQLite database in `~/.mercury`. It saves facts, preferences, goals, projects and relationships as you work, and uses them in later tasks. You can search that memory, pause learning, or clear it at any time. Read [how Mercury's memory works](/blog/how-mercury-agent-memory-works).

## Code in your repository

Mercury Code gives Mercury a coding workspace for exploring a repository, planning changes, editing files, running checks, working with Git and delegating pieces of larger jobs to sub-agents. Its completion contract is designed to require evidence, such as a build, test or type check, before changed code is reported as finished. Unfinished work is reported as paused or blocked, with the blocker named. Read [what Mercury Code is](/blog/what-is-mercury-code) and the [verification post](/blog/ai-coding-verification-bottleneck).

## Run on a schedule

Mercury can run recurring or one-shot scheduled tasks while its daemon is running. Examples include a morning briefing, recurring research, reminders and maintenance work. `mercury up` starts the background daemon, which can run as a service that starts on boot. For a long unattended run, read [running an agent overnight](/blog/running-an-agent-overnight).

## Run a team of bots

Mercury Bots are persistent specialists. Each one has its own persona, model, memory and permissions. You send a bot a job and keep talking to Mercury. The bot works in the background and delivers its result to its own thread. Read the [Mercury Bots post](/blog/mercury-bots).

## Use your computer

Optimus is Mercury's optional computer-use plugin. It lets Mercury see the screen, move the pointer, type and open apps, by chat or out loud with a talk key. Support differs across macOS, Windows and Linux, so check the setup for your system before you rely on it. Read [how Optimus works](/blog/how-optimus-works) and the [Optimus docs](https://mercuryagent.sh/docs/integrations/optimus).

## Control what Mercury is allowed to do

You choose one of three permission modes: Auto, Ask Me or Allow All. In Ask Me mode, Mercury asks before it writes files, runs shell commands or pushes code. Some commands never run in any mode, such as `sudo` and `rm -rf /`. File access is limited to the folders you allow. Mercury is not sandboxed at the operating system level, so approvals, the blocklist and folder scopes are its protection. Read the [permissions post](/blog/agent-permissions-least-privilege).

## Extend Mercury with skills and plugins

Mercury has two ways to grow:

- **Skills** give Mercury reusable instructions and workflows. Browse the community library at [skills.mercuryagent.sh](https://skills.mercuryagent.sh) and install one with `/skills install`.
- **Plugins** add deeper capabilities and integrations. Install one with `/plugins install`. Official examples are Optimus for computer use and WhatsApp for messaging and voice calls.

## Connect tools with MCP

Mercury can use tools from Model Context Protocol (MCP) servers. Add one with `mercury mcp add`, allow the tools you want, and the agent can call them next to its built-in tools. Every MCP call asks first by default. Read [how to connect MCP servers to Mercury Agent](/blog/how-to-connect-mcp-servers-to-mercury-agent).

## Talk to it from anywhere

Mercury works through the terminal, a local web dashboard, and the chat apps Telegram, Discord, Slack and Signal. These are built in. An optional WhatsApp plugin adds WhatsApp chat and voice calls. All of these share one tool set, one permission system and one memory, so you can start a task in the terminal and check on it from Telegram. Read the [Mercury 1.5 announcement](/blog/mercury-1-5) and the [Desktop tour](/blog/mercury-desktop-tour).

For access from outside your network, a new device must be approved with a short code before it can connect. Mercury Cloud is a separate hosted service. It keeps your agent reachable without port forwarding or certificates, and your Mercury can run without it. Read [how Mercury Cloud gives your local agent remote access](/blog/how-mercury-cloud-gives-your-local-agent-remote-access).

## Choose the model

Mercury is not tied to one provider. It supports Anthropic, OpenAI, DeepSeek, Grok, OpenRouter, Ollama (local and cloud), LM Studio, Atomic Chat, Rapid-MLX, GitHub Copilot, ChatGPT Plus or Pro, and any OpenAI-compatible endpoint. During a session, use `/models` to see your configured providers and `/models use <provider>` to switch. The switch is saved across restarts. If a provider fails during a task, Mercury can fall back to another and tells you it did. For the full list, read [which AI models Mercury Agent supports](/blog/which-ai-models-does-mercury-agent-support). To run fully on your own computer, read [how to use Mercury Agent with Ollama](/blog/how-to-use-mercury-agent-with-ollama).

## Install it

**For most desktop users:** download Mercury Desktop for macOS, Windows or Linux from [mercuryagent.sh/download](https://mercuryagent.sh/download).

**For servers and headless machines:** use the command-line installer. Read the script before you run it.

```bash
curl -fsSL https://mercuryagent.sh/install.sh | sh
```

## Privacy

Mercury's agent has no telemetry. When you use a hosted model, the prompts sent for inference go to the provider you configure. With Ollama local, model inference stays on your machine. Mercury is MIT licensed, so you can read the code on [GitHub](https://github.com/cosmicstack-labs/mercury-agent).

## Frequently asked questions

**What can Mercury Agent do?**
It remembers across sessions, works on code in your repositories with verification, runs scheduled tasks, runs background bots, connects to external tools through MCP, extends with skills and plugins, and takes requests from chat apps. Computer use is available through the optional Optimus plugin.

**Does Mercury Agent run locally?**
Yes. The agent runs on your machine and keeps its memory on your disk. Hosted models receive the prompts you send them. With Ollama local, inference stays on your machine. Mercury Cloud is a separate service. It provides remote access, Cloud models and the shared memory pool, and your agent does not need it to run.

**Which AI models does Mercury Agent support?**
Anthropic, OpenAI, DeepSeek, Grok, OpenRouter, Ollama (local and cloud), LM Studio, Atomic Chat, Rapid-MLX, GitHub Copilot, ChatGPT Plus or Pro, and OpenAI-compatible endpoints.

**Can Mercury Agent control my computer?**
Yes, through the optional Optimus plugin. It can see the screen, move the pointer, type and open apps, and every action follows your permission mode. Support varies by operating system.

## Sources

- [Mercury Agent homepage](https://mercuryagent.sh)
- [Mercury Desktop download](https://mercuryagent.sh/download)
- [Mercury Skills registry](https://skills.mercuryagent.sh)
- [Mercury Cloud docs](https://mercuryagent.sh/docs/cloud/mercury-cloud)
- [Optimus (computer use) docs](https://mercuryagent.sh/docs/integrations/optimus)
- [WhatsApp plugin docs](https://mercuryagent.sh/docs/integrations/whatsapp)
- [In-chat commands reference](https://mercuryagent.sh/docs/cli-commands/in-chat-commands)
- [Provider reference](https://mercuryagent.sh/docs/reference/provider-fallback)
- [Mercury 1.5.0 release notes](https://mercuryagent.sh/docs/releases/1.5.0)
- [Mercury source on GitHub](https://github.com/cosmicstack-labs/mercury-agent)
