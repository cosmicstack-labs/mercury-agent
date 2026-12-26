---
slug: cheapest-way-to-run-a-personal-ai-agent
title: "The Cheapest Way to Run a Personal AI Agent in 2027"
description: "Subscriptions, pay-as-you-go APIs, OpenRouter, free tiers and local Ollama: real prices from official pages on 25 Dec 2026, and what a day of agent use costs."
authors: [mercury-eng]
tags: [engineering, ai-agents, self-hosted-ai]
image: ./cover.jpg
keywords: [cheapest way to run an ai agent, cheapest llm api, personal ai agent cost, run ai agent for free, ollama local ai agent, openrouter free models, cheapest ai api 2027, deepseek api price, claude haiku price, gpt api price, ai agent subscription vs api, self-hosted ai agent cost]
draft: false
---

The cheapest way to run a personal AI agent is a free, open-source agent on a model you already pay for or can run yourself. Your bill then comes down to one choice: which model, and how you pay for it. The options are a subscription you may already have, pay-as-you-go API tokens, a router such as OpenRouter, a free tier, or a local model with Ollama, where you pay in hardware and electricity instead.

We build Mercury, a free MIT-licensed agent, so we are biased, and the examples below lean on what Mercury supports. Every price comes from the provider's official pricing page, fetched on 25 December 2026 and listed under Sources. Prices in this market change often. One of them changes on 1 January 2027, as noted below.

{/* truncate */}

## The agent itself can be free

Mercury costs nothing. It is [MIT licensed](https://github.com/cosmicstack-labs/mercury-agent/blob/main/LICENSE), runs on your own machine, and keeps its config, memory and keys in `~/.mercury`. Other open-source agents exist too. What you pay for is the model. Mercury talks to these, per its [provider docs](/docs/reference/provider-fallback) and `src/providers/provider-meta.ts`:

- **Your own subscription, no API key:** ChatGPT Plus or Pro, and GitHub Copilot, signed in through `mercury doctor`.
- **Pay-as-you-go APIs:** Anthropic, OpenAI, DeepSeek, Grok (xAI), Amazon Bedrock, MiMo, Ollama Cloud and several gateways.
- **Routers:** OpenRouter, AI/ML API, LiteLLM, and any OpenAI-compatible endpoint.
- **Local, no key:** Ollama, LM Studio, Atomic Chat, and Rapid-MLX on Apple Silicon Macs.

Mercury does not use a Gemini key for chat. In Mercury, a Gemini key powers speech, images, video and music.

## Option 1: a subscription you already pay for

If you already pay for ChatGPT or GitHub Copilot, an agent that signs in with that account adds no extra bill for the model.

| Subscription | Price on 25 Dec 2026 | Can Mercury use it? |
|---|---|---|
| [ChatGPT Plus](https://learn.chatgpt.com/docs/pricing) | $20 a month | Yes, sign in with ChatGPT Plus or Pro |
| [GitHub Copilot Pro](https://github.com/features/copilot/plans) | $10 a month, with usage measured in AI credits (1 credit = $0.01) | Yes, sign in with Copilot |
| [Ollama Pro](https://ollama.com/pricing) | $20 a month ($200 a year), $60 of cloud usage credits included | Yes, through Ollama Cloud |
| [Claude Pro](https://claude.com/pricing) | $20 a month, or $17 billed annually | No subscription sign-in; Mercury uses an Anthropic API key |

The catch is limits. A subscription has usage caps set by the provider, and the ChatGPT sign-in only works with the models on the endpoint Mercury uses, as the [provider docs](/docs/reference/provider-fallback) warn. If you hit the cap, Mercury falls back to the next provider you configured.

## Option 2: pay-as-you-go API tokens

With an API key you pay per million tokens (MTok), split into input (what the agent sends) and output (what the model writes). Agents send far more than they receive, because every turn resends instructions, tool definitions and history. Cached input, a prompt prefix the provider has already seen, is much cheaper. Here are the cheapest and the top models from each pricing page:

| Model | Input / MTok | Cached input / MTok | Output / MTok |
|---|---|---|---|
| OpenAI `gpt-6-luna` | $0.10 | $0.01 | $0.50 |
| Claude Haiku 5.5 (prompts up to 100,000 tokens) | $0.10 | $0.01 | $0.50 |
| Gemini 2.5 Flash-Lite (paid tier) | $0.10 | $0.01 | $0.40 |
| DeepSeek `deepseek-flash`, off-peak | $0.15 | $0.003 | $0.60 |
| DeepSeek `deepseek-flash`, peak | $0.30 | $0.006 | $1.20 |
| Claude Sonnet 5.6 | $2 | $0.10 | $10 |
| Claude Opus 5.6 | $4 | $0.20 | $20 |
| OpenAI `gpt-6.3-astra` | $8 | $0.40 | $40 |

Sources: [OpenAI API pricing](https://developers.openai.com/api/docs/pricing) (Standard tier, up to 272K input tokens), [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Google AI Studio pricing](https://aistudio.google.com/docs/pricing), [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing). DeepSeek's peak hours are 01:00 to 04:00 and 06:00 to 10:00 UTC on weekdays. Claude Haiku 5.5 costs five times as much once a prompt goes over 100,000 tokens. Google's Gemini 3.6 Flash and 3.8 Flash double from $0.75 to $1.50 input and from $3.75 to $7.50 output on 1 January 2027.

Two warnings before you compare these rows. First, a token is not the same size everywhere: Anthropic says its Claude 4.7 and later models use a tokenizer that "produces approximately 30% more tokens for the same text". The same conversation can cost a different number of tokens on each provider. Second, price per token says nothing about how many turns a model needs to finish a task. We have not measured that for this post.

Anthropic's API has no free tier, and the minimum credit purchase is $5. OpenAI's pricing page lists no free tier for text models.

## Option 3: OpenRouter

[OpenRouter](https://openrouter.ai/pricing) gives you one key for many providers. On its pricing page:

- **Model prices are not marked up.** You pay the provider's list price.
- **A 5.5% fee applies when you buy credits** on the Standard plan, never per request.
- **Free models:** 25+ free models, capped at 20 requests a minute and 50 a day, rising to 1,000 a day after you have bought at least $10 of credits.
- **Bring your own key:** the first $25,000 of list-price inference a month carries no OpenRouter fee, then 5%.

The free models are the closest thing to a free hosted agent, but an agent can use 50 requests quickly, because it makes a model request for each step of a task. Mercury allows up to 25 steps per request by default. Treat the free cap as enough for testing, not for daily use. Mercury supports OpenRouter natively, and 1.5.7 added a way to pin the endpoint it serves from ([release notes](/docs/releases/1.5.7)).

## Option 4: free tiers

Google's Gemini API has a free tier for its Flash and Flash-Lite models. Its [pricing page](https://aistudio.google.com/docs/pricing) marks free-tier content as "Used to improve our products: Yes", and paid-tier content as "No". If you send private files or messages through an agent, that difference matters more than the price. As noted above, Mercury uses Gemini keys for media, not for chat.

Grok's [pricing page](https://grok.com/pricing) lists a Free plan and Plus at $8 a month, which lists "Grok API access" alongside a shared AI usage pool. We did not check whether that access works with an ordinary API key in a third-party agent, so we make no claim either way.

## Option 5: a local model with Ollama

Running a model on your own computer has no per-token cost. [Ollama's pricing page](https://ollama.com/pricing) says local use is free and "always unlimited", and its [FAQ](https://docs.ollama.com/faq) says: "Ollama runs locally. We don't see your prompts or data when you run locally." Mercury's Ollama provider needs no key.

You pay in other ways:

- **Hardware.** On Windows, Ollama needs Windows 10 22H2 or newer, an NVIDIA driver 551.61 or newer for NVIDIA cards, or a ROCm or Vulkan driver for AMD, and at least 4 GB of disk for the program. Models "can be tens to hundreds of GB in size" ([Ollama on Windows](https://docs.ollama.com/windows)). The model also has to fit in your GPU's memory to run well. Ollama's FAQ says new models "must be able to completely fit in VRAM to allow concurrent model loads".
- **Electricity.** Measure your own machine with a plug-in power meter, then multiply: watts under load × hours a day ÷ 1,000 × your price per kWh = cost per day. We do not quote a figure, because it depends entirely on your GPU, your workload and your tariff.
- **Quality.** A model small enough for a laptop may need more turns, or fail at tool calls that a large hosted model handles. We have not benchmarked this.

Ollama Cloud is the middle option: Ollama's hosted large models, pay-as-you-go or through Pro ($20 a month with $60 of credits) or Max ($100 a month with $300 of credits).

## What a day of agent use costs

Here is the arithmetic for an example day that sends 2 million input tokens and gets 200,000 back, with no caching. These are not measurements of Mercury or of any real workload, only the list prices above applied to round numbers:

| Model | Input cost | Output cost | Per day | Per 30 days |
|---|---|---|---|---|
| Gemini 2.5 Flash-Lite | $0.20 | $0.08 | $0.28 | $8.40 |
| `gpt-6-luna` or Claude Haiku 5.5 | $0.20 | $0.10 | $0.30 | $9.00 |
| `deepseek-flash`, off-peak | $0.30 | $0.12 | $0.42 | $12.60 |
| Claude Sonnet 5.6 | $4.00 | $2.00 | $6.00 | $180 |
| Claude Opus 5.6 | $8.00 | $4.00 | $12.00 | $360 |
| `gpt-6.3-astra` | $16.00 | $8.00 | $24.00 | $720 |

The spread is about 85 times between the cheapest and the most expensive row. Caching narrows it in practice, because most of an agent's input is repeated: on Claude Haiku 5.5, a cache hit costs $0.01 per MTok instead of $0.10.

## How Mercury keeps the bill down

These are the controls Mercury has, from its README and docs:

- **A daily token budget** enforced on every turn, with per-bot budgets for [Mercury Bots](/docs/integrations/mercury-bots).
- **Token Saver**, which by default switches on at 75% of the daily budget and cuts output to 1,638 tokens per response, the step budget from 25 to 12 and the history window from 10 messages to 4 ([Token Saver docs](/docs/reference/token-saver)).
- **Cheap-provider routing**, off by default, which tries cheaper providers first while Token Saver is active (`/saver routing on`).
- **Prompt caching** and trimmed tool output, so repeat turns resend less, and the cost of each reply shown in the interface.
- **Fallback across providers**, so a capped subscription can hand over to a cheap API key or a local model.

A setup we would suggest trying: a cheap API model as the default, a local Ollama model as the fallback, and a daily budget you are comfortable losing. We cover what these features do in more detail in [Mercury Agent features](/blog/mercury-agent-features).

## FAQ

### Can I run an AI agent completely free?

Yes, with a free open-source agent and a local model through Ollama, if your hardware can run one. You still pay for electricity. Hosted free tiers such as OpenRouter's free models are capped at 50 requests a day before you buy credits, which an agent can use up quickly.

### Is a subscription or an API key cheaper for an AI agent?

It depends on how much you use it. If you already pay for ChatGPT Plus or GitHub Copilot, signing in with it adds nothing until you reach its usage cap. With an API key, the example day above comes to about $9 a month on the cheapest models and $360 to $720 a month on the top ones, at list prices and without caching.

### What is the cheapest LLM API right now?

Among the pages we checked on 25 December 2026, the lowest list input price was $0.10 per million tokens, shared by OpenAI `gpt-6-luna`, Claude Haiku 5.5 and Gemini 2.5 Flash-Lite. DeepSeek's off-peak cached input, at $0.003 per million tokens, was the lowest cached rate. We did not check every provider.

### Does OpenRouter charge more than going direct?

Not per token. OpenRouter says it bills at the provider's list price with no markup, and charges a 5.5% fee when you buy credits on the Standard plan.

### Is Mercury free?

Yes. Mercury is MIT licensed and free to run. You pay only your model provider, or nothing beyond electricity with a local model.

## Sources

All prices checked on 25 December 2026.

- [Anthropic API pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Claude plans](https://claude.com/pricing)
- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)
- [ChatGPT and Codex plans](https://learn.chatgpt.com/docs/pricing)
- [Google AI Studio (Gemini API) pricing](https://aistudio.google.com/docs/pricing)
- [DeepSeek API pricing](https://api-docs.deepseek.com/quick_start/pricing)
- [OpenRouter pricing](https://openrouter.ai/pricing)
- [Ollama pricing](https://ollama.com/pricing)
- [Ollama on Windows](https://docs.ollama.com/windows)
- [Ollama FAQ](https://docs.ollama.com/faq)
- [GitHub Copilot plans](https://github.com/features/copilot/plans)
- [Grok pricing](https://grok.com/pricing)
- Mercury: [README](https://github.com/cosmicstack-labs/mercury-agent#readme), [providers and fallback](/docs/reference/provider-fallback), [Token Saver](/docs/reference/token-saver), [1.5.7 release notes](/docs/releases/1.5.7), `src/providers/provider-meta.ts`
