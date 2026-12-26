---
slug: local-vs-cloud-ai-agents-privacy
title: "Local vs Cloud AI Agents: Which Keeps Your Data Private?"
description: "Where your prompts and files go with cloud agents, local agents on cloud APIs and fully local Ollama, with provider retention policies and what Mercury stores."
authors: [mercury-eng]
tags: [security, self-hosted-ai, ai-agents]
image: ./cover.jpg
keywords: [local vs cloud ai agent, ai agent privacy, local ai agent privacy, does openai train on api data, anthropic api data retention, gemini api data usage, ollama privacy, self-hosted ai agent, private ai assistant, run ai agent locally, ai data retention policy]
draft: false
---

Local vs cloud is the first privacy question people ask about an AI agent, and the honest answer is that "local" covers two very different setups. A local agent that calls a cloud model still sends your prompts, and whatever files the agent reads into them, to that model provider. Only a local agent on a local model, such as one served by Ollama on your machine, keeps the conversation on your hardware. This post maps where data goes in each setup, quotes the retention policies of the major providers from their own pages, and lists what Mercury stores on your disk. Mercury is our product and we're biased; every claim about Mercury below was checked in our code and docs.

{/* truncate */}

## Three setups, three data paths

| Setup | Where the agent runs | Where the model runs | What leaves your machine |
|---|---|---|---|
| Cloud agent | Vendor's servers or VM | Vendor's servers | Your prompts, the files and repos you give it, the agent's working state |
| Local agent, cloud model | Your machine | Provider's servers | Each prompt sent to the model, including any file contents, command output or memory the agent puts in it |
| Local agent, local model | Your machine | Your machine (Ollama, LM Studio, Rapid-MLX...) | Nothing for the model itself. Other features may still use the network |

**Cloud agents** run the whole loop on the vendor's side. Claude Code's [cloud sessions](https://code.claude.com/docs/en/security) run shell commands and file edits "in an isolated, Anthropic-managed VM", and GitHub Copilot's cloud agent works in a cloud sandbox on GitHub's side. Your code lives there for the session.

**A local agent on a cloud model** keeps your files and history on your disk, but the model only sees what's in the request, so the agent sends it. If the agent reads `notes.md` to answer you, the contents of `notes.md` go to the provider in that request. A local agent changes what's stored and where it runs. It doesn't change who sees the prompt.

**A local agent on a local model** sends nothing to a model provider. Ollama's [FAQ](https://docs.ollama.com/faq) says: "Ollama runs locally. We don't see your prompts or data when you run locally." It binds to `127.0.0.1` port 11434 by default. One catch: Ollama also offers cloud models, where "inference runs on Ollama's cloud service" ([Ollama Cloud docs](https://docs.ollama.com/cloud)). Pick a cloud model and your prompts leave the machine, even though you're still typing into Ollama.

## What providers keep: retention policies

When your agent uses a cloud model, the provider's policy for that product decides what happens next. API terms and consumer app terms differ, and an agent with an API key falls under the API terms.

| Provider and product | Used for training by default? | Retention, as stated |
|---|---|---|
| OpenAI API | No: "not used to train or improve OpenAI models" unless you opt in | Abuse monitoring logs "for up to 30 days"; Zero Data Retention for eligible endpoints with OpenAI's approval |
| ChatGPT Free, Plus, Pro | Yes: "data sharing is enabled by default" | Temporary chats "may be retained for up to 30 days for safety purposes" |
| Anthropic API | Not covered on the retention page we read | Inputs and outputs deleted "within 30 days of receipt or generation", with exceptions |
| Claude Free, Pro, Max (training on) | Your choice in settings | De-identified data "for up to 5 years in our model training pipelines" |
| Gemini API, unpaid | Yes: used "to provide, improve, and develop Google products" | Human reviewers may read input and output; no period stated |
| Gemini API, paid | No: Google "doesn't use your prompts" to improve products | Logged "for a limited period of time" for abuse detection; no period stated |
| Ollama, local model | Not applicable | Nothing sent |
| Ollama, cloud model | No: "We do not use them to train models" | The FAQ says Ollama does "not store or log that content" |

Details behind the table, all from pages fetched on 25 December 2026:

- **OpenAI API.** The [data controls guide](https://developers.openai.com/api/docs/guides/your-data) lists exceptions even under Zero Data Retention: non-eligible endpoints such as files, batches and vector stores may store state, and images flagged by the CSAM classifier are kept for review. Data sent to third-party MCP servers follows those servers' policies.
- **ChatGPT consumer.** The [data controls FAQ](https://help.openai.com/en/articles/7730893-data-controls-faq) says you turn training off under Settings, Data controls, "Improve the model for everyone."
- **Anthropic API.** The [commercial retention article](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) lists exceptions: services with longer retention you control (the Files API), a zero data retention agreement, Usage Policy enforcement, and the law. The [consumer article](https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data) says flagged content is kept "for up to 2 years" and classification scores "for up to 7 years", and deleted conversations leave back-end storage within 30 days.
- **Gemini API.** The [terms](https://aistudio.google.com/docs/terms) split unpaid and paid use. On the unpaid tier, data is disconnected from your account and API key before human review.

Two practical points follow. A free API tier can cost you privacy: on Gemini's unpaid tier, your prompts help train Google's products and may be read by people. And "30 days" is the common floor for abuse monitoring on paid APIs, so even with training off, a cloud model provider holds your prompts for a while unless you've arranged zero retention.

## What Mercury stores on your machine

Mercury is a local agent. Its runtime data lives in `~/.mercury/` (or `$MERCURY_HOME`), set in `src/utils/config.ts`. The [configuration reference](/docs/reference/configuration) lists the main files. From the docs and code:

| Path | What's in it |
|---|---|
| `~/.mercury/mercury.yaml` | Main config: providers, channels, budget |
| `~/.mercury/.env` | API keys and tokens |
| `~/.mercury/sessions/` | Chat sessions |
| `~/.mercury/memory/second-brain/second-brain.db` | Beliefs about you, with evidence, in SQLite ([second brain docs](/docs/reference/second-brain)) |
| `~/.mercury/soul/*.md` | Personality files you can edit |
| `~/.mercury/permissions.yaml` | Approval rules |
| `~/.mercury/undo/` | Copies of files a task changed, kept 14 days, folders mode 0700 |
| `~/.mercury/security/audit.jsonl` | Security log: pairing, approvals, revocations |
| `~/mercury-artifacts/` | Files Mercury makes for you, one folder per chat |

The agent's file tools can't read the sign-in files: device tokens, browser sessions, and the GitHub and ChatGPT sign-ins (`src/security/protected-paths.ts`). In 1.5.7 they can still read `~/.mercury/.env`, which holds your API keys. We found that while writing these posts and fixed it: from the next release, reading that file asks you every time and shell commands that name it are blocked. We searched `src/` for analytics or telemetry libraries (PostHog, Sentry, Mixpanel, "telemetry", "analytics") and found none.

## What Mercury sends, and to whom

Being local doesn't make Mercury private on its own. Here's what goes out:

- **Your model provider gets your prompts.** During [setup](/docs/getting-started/setup) you choose from DeepSeek, OpenAI, Anthropic, Grok, Ollama Cloud, Ollama Local, Atomic Chat, Rapid-MLX or any OpenAI-compatible server. With anything but a local server, each turn's prompt, including file contents, command output and recalled memories Mercury includes, goes to that provider under its terms above.
- **Recall by meaning sends belief text to your chat provider.** ADR-055 embeds beliefs using your default chat provider's embeddings endpoint. When that provider has none (Anthropic, DeepSeek), Mercury uses a local Ollama you enabled. The ADR says a key for another cloud provider "is never used on its own", so belief text goes to the provider you already chose and no one else. Turn it off with `memory.embeddings.enabled: false`.
- **Update checks fetch a signed manifest** from `https://mercuryagent.sh/updates/manifest.json`, with a copy on raw.githubusercontent.com as the fallback (`src/updates/manifest.ts`).
- **Mercury Cloud is optional.** If you run `mercury cloud connect`, Mercury keeps a WebSocket to `backend.mercuryagent.sh`, and the [Mercury Cloud docs](/docs/cloud/mercury-cloud) describe a remote dashboard that sends messages and views memory over it, plus a shared memory pool across your agents. Sharing learning into that pool is off by default (`shareLearning` in `src/memory/user-memory.ts`). Mercury Cloud also offers hosted models; choosing one sends prompts to our backend. Our docs don't publish a retention period for Mercury Cloud, and we'd rather say that than make one up.
- **Channels you connect** (Telegram, Slack, Discord and others) carry your messages through those services.

For a conversation that never leaves your machine, run Mercury with Ollama Local, Rapid-MLX or another local server, don't connect Mercury Cloud or a messaging channel, and leave web tools unused in that chat. Update checks still contact mercuryagent.sh.

## Which setup to pick

If the data is sensitive enough that a 30-day abuse-monitoring window is a problem, use a local model, or arrange zero retention with your provider. If you want a stronger model, a local agent on a paid API keeps your files, history and memory on your disk and sends only what each turn needs, under API terms that don't train on it by default. A cloud agent is the easiest to start with and puts the most in someone else's hands. For the other risks of letting an agent loose on your machine, see our [AI agent security checklist](/blog/ai-agent-security-checklist) and [how Mercury cloud remote access works](/blog/how-mercury-cloud-gives-your-local-agent-remote-access).

## FAQ

**Does a local AI agent keep my data private?**
Only if the model is local too. A local agent using a cloud model sends every prompt, and anything the agent puts in it, to that provider.

**Does OpenAI train on API data?**
Not by default. OpenAI says API data "is not used to train or improve OpenAI models" unless you opt in, and keeps abuse monitoring logs for up to 30 days.

**Is Ollama private?**
Local models, yes: Ollama says it doesn't see your prompts when you run locally. Ollama's cloud models run on its servers, so prompts leave your machine.

**How long does Anthropic keep API data?**
Its privacy center says API inputs and outputs are deleted within 30 days, with exceptions such as the Files API, zero retention agreements, policy enforcement and legal requirements.

**Where does Mercury store my data?**
In `~/.mercury/` on your machine, plus `~/mercury-artifacts/` for files it makes. Prompts still go to whichever model provider you choose.

## Sources

All pages checked on 25 December 2026.

- [OpenAI: Data controls in the OpenAI platform](https://developers.openai.com/api/docs/guides/your-data)
- [OpenAI: Data controls FAQ](https://help.openai.com/en/articles/7730893-data-controls-faq)
- [Anthropic: How long do you store my organization's data](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)
- [Anthropic: How long do you store my data](https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data)
- [Google: Gemini API additional terms](https://aistudio.google.com/docs/terms)
- [Ollama: FAQ](https://docs.ollama.com/faq)
- [Ollama: Cloud](https://docs.ollama.com/cloud)
- [Claude Code: Security (cloud execution)](https://code.claude.com/docs/en/security)
- Mercury: [Configuration](/docs/reference/configuration), [Second brain](/docs/reference/second-brain), [Setup](/docs/getting-started/setup), [Mercury Cloud](/docs/cloud/mercury-cloud), [ADR-055 in DECISIONS.md](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md), `src/utils/config.ts`, `src/security/protected-paths.ts`, `src/updates/manifest.ts`, `src/memory/user-memory.ts`
