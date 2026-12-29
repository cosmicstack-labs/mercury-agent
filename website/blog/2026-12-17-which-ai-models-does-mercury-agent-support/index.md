---
slug: which-ai-models-does-mercury-agent-support
title: "Which AI Models Does Mercury Agent Support?"
description: "Mercury supports Claude, OpenAI, DeepSeek, Grok, Ollama and more. See supported providers, local models, subscriptions and how to switch between them."
authors: [tashiriskhan]
tags: [product, self-hosted-ai]
image: ./cover.jpg
keywords: [mercury agent supported models, mercury agent models, which ai models does mercury agent support, mercury ai agent providers, mercury agent claude, mercury openai, mercury ollama, mercury chatgpt plus]
date: 2026-12-23
draft: false
---

Mercury is not tied to one model. You pick a provider, add its key or sign in, and switch models whenever you want. Here is what is supported today, how each option connects, and what happens when a provider fails. For the whole product, see our [Mercury Agent features guide](/blog/mercury-agent-features).

{/* truncate */}

## Supported Mercury providers at a glance

| Type | Current documented options |
| --- | --- |
| API key | OpenAI, Anthropic, DeepSeek, Grok (xAI), Ollama Cloud |
| Local | Ollama Local, LM Studio, Atomic Chat, Rapid-MLX |
| Compatible endpoint | OpenAI Compatible (any server with a custom base URL) |
| Subscription or sign-in | ChatGPT Plus or Pro, GitHub Copilot |
| Mercury service | Mercury Cloud |
| Other providers | OpenRouter, LiteLLM, AWS Bedrock, MiMo, Atlas Cloud, RunCrate, CloudGPU |

The table is not a complete list. The "other providers" row names the ones found in Mercury's source, and `mercury doctor` lists most of them, though not LiteLLM or AWS Bedrock.

## How to add a provider

Run `mercury doctor` and pick the providers you want from the numbered list. For each one, the next step depends on its type:

| Provider type | What you enter in `mercury doctor` | Then |
| --- | --- | --- |
| API key (OpenAI, Anthropic, DeepSeek, Grok, Ollama Cloud) | Your API key, or press Enter to skip | Pick a model from the list Mercury fetches for your key |
| Subscription (ChatGPT Plus or Pro, GitHub Copilot) | Sign in when prompted, with no key | Pick a model from the list your account can use |
| Ollama Local | The base URL of your Ollama server | Pick a model that Ollama reports |
| LM Studio, Atomic Chat or Rapid-MLX | The base URL, or press Enter for the default (`http://127.0.0.1:1234/v1` for LM Studio, `http://127.0.0.1:1337/v1` for Atomic Chat, `http://127.0.0.1:8000/v1` for Rapid-MLX) | Pick a model from the list |
| OpenAI Compatible | The server's base URL, then an optional API key | Pick a model from the list, or type its name |

When more than one provider is set up, `mercury doctor` also asks which one to use first.

## Hosted models, with your key

- **OpenAI** gives you GPT models. The same key also powers voice calls.
- **Anthropic** gives you Claude models.
- **DeepSeek** gives you DeepSeek chat and reasoning models.
- **Grok (xAI)** gives you Grok models.
- **Ollama Cloud** gives you large open models hosted by Ollama.

Add a key during `mercury doctor`. Mercury then fetches the models that key can use, so the list matches your account.

## Local models

- **Ollama Local** runs models you download yourself. Model inference stays on your machine and no provider API key is required. Connected tools such as web search can still contact external services when you use them. Setup is in our [Ollama guide](/blog/how-to-use-mercury-agent-with-ollama).
- **LM Studio** serves models you load in LM Studio, through its local Developer API. Turn that API on before you run `mercury doctor`.
- **Atomic Chat** also serves models on this computer.
- **Rapid-MLX** serves models from a local server on your computer.

## Subscriptions and sign-in

**ChatGPT Plus or Pro** and **GitHub Copilot** sign in when prompted, so you don't paste an API key. Mercury then lists the models your account can use. Run `mercury doctor` to sign in.

## Mercury Cloud

Mercury Cloud is a hosted backend that pairs with your local Mercury install. It gives you remote access and Cloud models. In setup, it is offered as the quick start with no API keys.

## Compatible endpoints

If a server speaks the OpenAI API, Mercury can connect to it. This is the route for OpenAI-compatible providers and self-hosted servers. In `mercury doctor`, choose OpenAI Compatible and answer the prompts:

```text
Server base URL: http://localhost:8080/v1
API key (optional, press Enter to skip):
```

Mercury then fetches the models the server lists, and you pick one.

## Can Mercury use Claude, GPT and local models?

Yes, through different access paths. Claude and GPT models use your Anthropic and OpenAI keys. Local models run on your computer through Ollama Local, LM Studio, Atomic Chat or Rapid-MLX, with no key needed. If you already pay for ChatGPT Plus or Pro, or GitHub Copilot, you can sign in instead of adding a key. You can set up more than one of these at the same time.

## Can you switch models without restarting Mercury?

Yes. In chat, type `/models` to see your configured providers and the current one:

```text
/models                  see configured providers and the current one
/models use openai       switch to OpenAI (use a provider name from /models)
```

The change applies to your next message and is saved as the default, so it survives a restart. To add a key or change a model, run `mercury doctor`.

## What happens when a provider goes down?

Mercury tries your default provider first. If it fails, Mercury moves to the next usable provider in order and skips any provider whose key was rejected. You get a short notice that names the provider that failed and the one the task continues on. When your default is not Mercury Cloud, Mercury Cloud is tried last. The backup does not become the new default: your next message starts again from your configured default.

## Which one should you pick?

- **Want to start now?** Use Mercury Cloud. Setup offers it with no API keys.
- **Already have API access to OpenAI, Anthropic, DeepSeek or Grok?** Use your existing provider key.
- **Already pay for ChatGPT Plus, ChatGPT Pro or GitHub Copilot?** Sign in and skip the key.
- **Want privacy or no per-token cost?** Run Ollama Local on your computer.

Provider names and setup steps can change between releases. If a provider is missing here, check the Mercury docs or run `mercury doctor`.

## Sources

- [Provider reference](https://mercuryagent.sh/docs/reference/provider-fallback): provider list and fallback behaviour. This page still says Mercury remembers the last successful provider. The current source does not, so this article follows the source.
- [In-chat commands](https://mercuryagent.sh/docs/cli-commands/in-chat-commands): `/models` and `/models use <provider>`.
- [Mercury Cloud docs](https://mercuryagent.sh/docs/cloud/mercury-cloud): the Mercury Cloud service.
- Mercury source: `src/index.ts` (provider setup prompts and default local addresses), `src/providers/registry.ts` (default provider, fallback order, rejected keys), `src/core/agent.ts` (provider fallback notice).
- [How to use Mercury Agent with Ollama](/blog/how-to-use-mercury-agent-with-ollama).
