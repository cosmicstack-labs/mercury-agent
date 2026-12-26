---
slug: ai-agents-that-work-with-ollama
title: "Best AI Agents That Work With Ollama and Local Models"
description: "Nine AI agents whose official docs show Ollama or local model support, with each doc page quoted, the setup it expects and its context-window caveats."
authors: [mercury-eng]
tags: [engineering, ai-agents, ai-agent-comparison, self-hosted-ai]
image: ./cover.jpg
keywords: [ai agents that work with ollama, ollama ai agent, local llm agent, ai agent local models, ollama agent framework, run ai agent locally, lm studio ai agent, ollama tool calling, ollama context length agent, offline ai agent, mercury agent ollama, openclaw ollama]
draft: false
---

These are the AI agents that work with Ollama and local models according to their own documentation: Mercury, OpenClaw, Hermes Agent, goose, OpenHands, Letta Code, OpenCode, Cline and Open Interpreter. For each one we found the official doc page, quoted it, and noted the setup it expects and the caveats it gives. Mercury is our product, so we are biased. We did not run the other eight with Ollama for this post. Their rows come from their docs as fetched on 25 December 2026, and Mercury's come from our source code and docs.

{/* truncate */}

## How we checked

An agent is listed only if a page on its official docs site, or its own repository, names Ollama or another local model server and says how to connect it. A forum post or a third-party tutorial was not enough. Each quote below was checked word for word against the page text.

The same warning came up again and again: **Ollama's default context window is too small for agents.** goose's docs put the default at 4,096 tokens. OpenHands asks for at least 22,000. Hermes Agent refuses to start with less than 64,000. If an agent works in chat but ignores its tools, the context window is the first thing to check.

## At a glance

| Agent | Licence | Official doc page | How it reaches Ollama | Context guidance in its docs |
|---|---|---|---|---|
| Mercury | MIT | [Providers](/docs/reference/provider-fallback) | Built-in Ollama Local provider, OpenAI-compatible path | None; Mercury does not set it |
| OpenClaw | MIT | [Ollama](https://docs.openclaw.ai/providers/ollama) | Ollama's native `/api/chat` | Advanced config page; not checked |
| Hermes Agent | MIT | [LLM and model providers](https://hermesagent.com/docs/integrations/providers) | "Custom endpoint" at `http://localhost:11434/v1` | At least 64,000 tokens |
| goose | Apache-2.0 | [Configure LLM provider](https://goose-docs.ai/docs/getting-started/providers) | Built-in Ollama provider, or in-process local models | Raise above the 4,096 default |
| OpenHands | MIT | [Run local LLMs](https://docs.openhands.dev/openhands/usage/llms/local-llms) | Ollama, LM Studio, vLLM, SGLang | At least 22,000 tokens |
| Letta Code | Apache-2.0 | [Models](https://docs.letta.com/letta-code/models) | Built-in Ollama or LM Studio provider, local agents only | Not stated on that page |
| OpenCode | MIT | [Providers](https://opencode.ai/docs/providers) | Discovers Ollama models automatically | Not stated on that page |
| Cline | Apache-2.0 | [Local models](https://docs.cline.bot/provider-config/ollama) | Ollama provider at `http://localhost:11434` | No number; suggests Compact Prompt |
| Open Interpreter | Apache-2.0 | [Model providers](https://www.openinterpreter.com/docs/terminal/providers) | Built-in `ollama` provider | No setup steps on that page |

Licences are from each project's LICENSE file on GitHub.

## Mercury

Mercury has a provider called **Ollama Local**, labelled "Ollama (this computer)" in setup, with the blurb "Models you run yourself with Ollama. Free and private." It needs no API key. The [providers reference](/docs/reference/provider-fallback) says Ollama Local needs no API key: you set `OLLAMA_LOCAL_ENABLED=true` and `OLLAMA_LOCAL_MODEL` to the local model you want. Mercury has no default local model, so set one yourself.

```bash
ollama pull gpt-oss:20b
export OLLAMA_LOCAL_ENABLED=true
export OLLAMA_LOCAL_MODEL=gpt-oss:20b
mercury
```

What the code does, so you know what to expect:

- **The default base URL is `http://127.0.0.1:11434/v1`** (`src/utils/config.ts`). Mercury talks to Ollama through its OpenAI-compatible endpoint. The comment in `src/providers/registry.ts` explains why: the `ollama-ai-provider` package is not compatible with the AI SDK version Mercury uses. OpenClaw's docs warn that the `/v1` path breaks tool calling in their setup. We have not measured that for Mercury in this post, and we note it so you can watch for it.
- **Mercury does not raise Ollama's context window.** We found no code that sets it, so set `OLLAMA_CONTEXT_LENGTH` on the Ollama server yourself.
- **Thinking models are detected.** Mercury asks Ollama's `/api/show` whether a model lists the `thinking` capability before it offers a reasoning-effort setting (`src/providers/reasoning-discovery.ts`).
- **Other local servers** have their own providers: LM Studio (`http://127.0.0.1:1234/v1` by default), Atomic Chat (`127.0.0.1:1337/v1`) and Rapid-MLX for Apple Silicon (`127.0.0.1:8000/v1`, added in [1.5.7](/docs/releases/1.5.7)).
- **Remote Ollama behind a password** works: the 1.5.2 changelog added `username` and `password` for Ollama Local, sent as HTTP Basic auth.
- **Memory can stay local too.** [Recall by meaning](/docs/reference/second-brain) can use a local Ollama embedding model (`ollama pull nomic-embed-text`), and the docs say Mercury uses your local Ollama for embeddings when your chat provider has none and you have turned Ollama on.

Ollama Cloud is a separate provider that needs a key. Don't confuse the two.

## OpenClaw

The [OpenClaw Ollama page](https://docs.openclaw.ai/providers/ollama) says: "OpenClaw talks to Ollama's native API (`/api/chat`)." It sets `baseUrl` to `http://host:11434` with no `/v1` suffix, and warns:

> Do not use the `/v1` OpenAI-compatible URL (`http://host:11434/v1`). It breaks tool calling and models can emit raw tool-call JSON as plain text.

You can pull a model from the Control UI. Its troubleshooting section covers detection, connection, tool-call JSON, garbled output, timeouts and WSL2 crash loops.

## Hermes Agent

Hermes connects to Ollama as a "Custom endpoint". Its [providers page](https://hermesagent.com/docs/integrations/providers) is direct about the context problem: "Ollama does not use your model's full context window by default." It also says "You cannot set context length through the OpenAI-compatible API," so you set it on the server:

```bash
OLLAMA_CONTEXT_LENGTH=64000 ollama serve
hermes model   # choose "Custom endpoint", enter http://localhost:11434/v1
```

The same page says Hermes "requires at least 64,000 tokens of context for agent use with tools" and rejects smaller windows at startup. It also covers LM Studio, vLLM, SGLang and llama.cpp, with the flags each needs for tool calling.

## goose

goose's [provider docs](https://goose-docs.ai/docs/getting-started/providers) describe Ollama as a "Local model runner supporting Qwen, Llama, DeepSeek, and other open-source models." Setup runs through `goose configure`, and the host defaults to `localhost:11434`. The docs warn: "goose extensively uses tool calling, so models without it can only do chat completion." They also say that if goose ignores extensions or `.goosehints`, the 4,096-token default is likely too low.

goose can also skip Ollama. The desktop app offers "Use a Local Model", and the [April 2026 blog post](https://goose-docs.ai/blog/2026/04/24/use-goose-with-built-in-local-inference) describes built-in local inference that runs models in-process.

## OpenHands

The [OpenHands local LLM page](https://docs.openhands.dev/openhands/usage/llms/local-llms) covers LM Studio, Ollama, vLLM and SGLang. It opens with a fair warning: "Local LLMs can have limited functionality; use a capable model and GPU-backed server for the best experience." For Ollama it says to set `OLLAMA_CONTEXT_LENGTH` to at least 22000, because "OpenHands requires a large context size to work properly." Its first recommended model is Qwen3.6-35B-A3B.

## Letta Code

The [Letta models page](https://docs.letta.com/letta-code/models) gives two ways to use local models. The fully local one: "Run the agent and model locally. Use local setup, open `/connect`, and choose the built-in Ollama or LM Studio provider." It adds: "Both the agent state and model endpoint remain on your machine." If your agent runs in Letta Cloud instead, the endpoint must be reachable from the public internet.

## OpenCode

The [OpenCode providers page](https://opencode.ai/docs/providers) says: "Start Ollama and pull a model." OpenCode then discovers your models and adds them to `/models` without an account. For a remote Ollama, you set `settings.baseURL` and include `/v1`. It also says "LM Studio and vLLM also have built-in local discovery."

## Cline

The [Cline local models page](https://docs.cline.bot/provider-config/ollama) begins: "Run Cline with local inference on your machine." You pick the Ollama provider in Cline's settings and set the base URL to `http://localhost:11434`. It recommends turning on **Use Compact Prompt**, and gives no specific context number.

## Open Interpreter

The [Open Interpreter providers page](https://www.openinterpreter.com/docs/terminal/providers) lists `ollama` as a built-in provider described as "Ollama local OSS", and mentions `--oss` and `--local-provider` flags. That page gives no step-by-step setup, so we list Open Interpreter with that gap noted.

## Picking one

- **A personal agent in your chat apps on a local model:** Mercury, OpenClaw or Hermes Agent. Set the Ollama context window first.
- **No Ollama at all, model inside the app:** goose's built-in local inference.
- **Coding with a strong GPU:** OpenHands, Cline or OpenCode.
- **Agent state and model both on your machine, memory first:** Letta Code in local setup.

Our [self-hosted open-source agents list](/blog/best-open-source-self-hosted-ai-agents) covers licences and hosting, and [how Mercury's memory works](/blog/how-mercury-agent-memory-works) explains what stays on your disk.

## FAQ

**Which AI agents work with Ollama?** All nine agents above document Ollama support on an official page: Mercury, OpenClaw, Hermes Agent, goose, OpenHands, Letta Code, OpenCode, Cline and Open Interpreter.

**Why does my agent ignore its tools on Ollama?** Usually the context window or the model. goose and OpenHands say the 4,096-token Ollama default is too small, and Hermes needs at least 64,000 tokens. Raise it with `OLLAMA_CONTEXT_LENGTH`, and pick a model that supports tool calling.

**Should I use Ollama's `/v1` URL or the native API?** It depends on the agent. OpenClaw says to use the native URL. Hermes, OpenCode and Mercury use the `/v1` OpenAI-compatible path. Follow your agent's own docs.

**Can an AI agent run fully offline?** The model can, with Ollama or LM Studio. Features like web search or chat channels still need a network, and some agents need an account for parts of their setup.

## Sources

All checked on 25 December 2026.

- Mercury: [Providers reference](/docs/reference/provider-fallback), [Second Brain](/docs/reference/second-brain), [1.5.7 release notes](/docs/releases/1.5.7), and the [Mercury source code](https://github.com/cosmicstack-labs/mercury-agent) (`src/utils/config.ts`, `src/providers/registry.ts`, `src/providers/reasoning-discovery.ts`, `src/providers/provider-meta.ts`)
- OpenClaw: [Ollama provider docs](https://docs.openclaw.ai/providers/ollama), [repository](https://github.com/openclaw/openclaw)
- Hermes Agent: [LLM and model providers](https://hermesagent.com/docs/integrations/providers), [repository](https://github.com/NousResearch/hermes-agent)
- goose: [Configure LLM provider](https://goose-docs.ai/docs/getting-started/providers), [built-in local inference post](https://goose-docs.ai/blog/2026/04/24/use-goose-with-built-in-local-inference), [repository](https://github.com/aaif-goose/goose)
- OpenHands: [Run local LLMs with OpenHands](https://docs.openhands.dev/openhands/usage/llms/local-llms), [repository](https://github.com/OpenHands/OpenHands)
- Letta Code: [Models](https://docs.letta.com/letta-code/models), [repository](https://github.com/letta-ai/letta-code)
- OpenCode: [Providers](https://opencode.ai/docs/providers), [repository](https://github.com/anomalyco/opencode)
- Cline: [Local models](https://docs.cline.bot/provider-config/ollama), [repository](https://github.com/cline/cline)
- Open Interpreter: [Model providers](https://www.openinterpreter.com/docs/terminal/providers), [repository](https://github.com/openinterpreter/openinterpreter)
