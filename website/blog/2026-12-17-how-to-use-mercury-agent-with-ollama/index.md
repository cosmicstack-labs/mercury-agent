---
slug: how-to-use-mercury-agent-with-ollama
title: "How to Use Mercury Agent With Ollama: Run Your AI Agent Locally"
description: "Connect Mercury Agent to Ollama and run its AI model locally. Install Ollama, pull a model, configure Mercury, and switch between local models."
authors: [tashiriskhan]
tags: [product, self-hosted-ai]
image: ./cover.jpg
keywords: [mercury agent ollama, ollama ai agent, run ai agent locally, local ai agent ollama, ollama local model agent]
date: 2026-12-23
draft: false
---

Ollama runs open models on your own computer. Mercury Agent can use them as its brain. When Mercury uses Ollama Local for model inference, your prompts don't go to a hosted model provider, and there are no per-token API charges. Mercury can still reach the network when you ask it to use a web or API tool, so the privacy claim covers the model, not every action. For the whole product, see our [Mercury Agent features guide](/blog/mercury-agent-features).

## How the setup works

With Ollama Local, the model runs on your machine:

```text
You → Mercury Agent → Ollama → local model (your computer)
```

With a hosted provider, the model runs in the cloud:

```text
You → Mercury Agent → hosted provider → cloud model
```

Here is how to set it up in about five minutes.

{/* truncate */}

## What you need

- Ollama, installed and running on the same computer as Mercury
- Mercury Agent installed
- Enough disk space and memory for the model you choose. Smaller models run on modest hardware. Larger ones need more.

## Step 1: Install a model in Ollama

Install Ollama from [ollama.com](https://ollama.com). Then download a model. This example uses `llama3.2`:

```bash
ollama pull llama3.2
ollama list
```

`ollama list` should show the model. Ollama serves its API at `http://127.0.0.1:11434` by default.

## Step 2: Connect Mercury to Ollama

You can do this in the setup wizard or with environment variables.

**In the wizard:** choose **Ollama Local**. Type the base URL, `http://127.0.0.1:11434/v1` (on a first setup, pressing Enter skips Ollama Local). Then pick the model you pulled from the list. If you set up more than one provider, pick Ollama Local as the one to use first.

**With environment variables:** add these to `~/.mercury/.env` before your first setup. Once `~/.mercury/mercury.yaml` exists, its provider settings win over these variables, so use the wizard instead.

```bash
OLLAMA_LOCAL_ENABLED=true
OLLAMA_LOCAL_MODEL=llama3.2
DEFAULT_PROVIDER=ollamaLocal
```

Ollama Local needs no API key.

## Step 3: Chat

Start Mercury and send a message. It now answers with your local model.

To see your configured providers and their models, type `/models` in chat. To switch the default provider, use `/models use <provider>`. The switch is saved and survives a restart.

```text
/models
/models use ollamaLocal
```

## Ollama Local vs Ollama Cloud

Ollama also hosts larger models in the cloud. That is a separate provider in Mercury, called **Ollama Cloud**.

| | Ollama Local | Ollama Cloud |
|---|---|---|
| Model runs | Your computer | Ollama's servers |
| API key | No | Yes, `OLLAMA_CLOUD_API_KEY`, created in your Ollama account settings |
| Mercury provider | Ollama Local | Ollama Cloud |
| Prompts leave your computer | No | Yes |

Use Ollama Local if privacy is the reason you chose Ollama.

## If Mercury cannot find your models

If Mercury says it could not fetch models for Ollama Local, check these three things:

1. **Is Ollama running?** Run `ollama list`. If it fails, start Ollama.
2. **Is the base URL right?** The default is `http://127.0.0.1:11434/v1`. Older installs may use `/api`. Mercury switches the default local `/api` address to `/v1` automatically.
3. **Did you pull a model?** An empty Ollama has nothing to list.

Then run `mercury doctor` to check the setup.

## Other local options

Ollama is not the only local option. Mercury also works with LM Studio, Atomic Chat and Rapid-MLX. For the full list, see [which AI models Mercury Agent supports](/blog/which-ai-models-does-mercury-agent-support).

## Sources

- [Ollama](https://ollama.com): installation and the model library.
- Ollama account settings: where the API key for Ollama Cloud is created.
- Mercury source: `src/utils/config.ts` (`OLLAMA_LOCAL_ENABLED`, `OLLAMA_LOCAL_MODEL`, `OLLAMA_CLOUD_API_KEY`, the default local base URL, and the `/api` to `/v1` switch) and `src/index.ts` (setup wizard).
- [Which AI models Mercury Agent supports](/blog/which-ai-models-does-mercury-agent-support).
