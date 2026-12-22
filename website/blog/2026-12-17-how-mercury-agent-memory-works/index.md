---
slug: how-mercury-agent-memory-works
title: "How Mercury Agent Memory Works: Inside the Second Brain"
description: "How Mercury stores what it learns about you as beliefs with evidence, in a local SQLite file, and how you read, correct or forget any of it."
authors: [tashiriskhan]
tags: [product, ai-agent-memory, self-hosted-ai, ai-agents]
image: ./cover.jpg
keywords: [mercury agent memory, mercury second brain, ai agent persistent memory, ai agent with long term memory, local ai agent memory]
date: 2026-12-22
---

Mercury remembers you as a set of beliefs. Each belief is one claim about you, the evidence for and against it, and how sure Mercury is. All of it lives in a local SQLite file on your machine, and you can read, correct or forget any of it. For the wider picture, see our [Mercury Agent features guide](/blog/mercury-agent-features).

{/* truncate */}

## Where it lives

Everything is stored in `~/.mercury/memory/second-brain/second-brain.db`.

The database stays on your machine. What does leave it is the context in each prompt: before a message, Mercury sends the beliefs relevant to that message to the model provider you chat with, as it would send any other context.

Mercury Cloud is a separate service. Nothing from your Second Brain reaches its shared memory pool unless you turn on Shared Learning, which is off by default. When it is on, the memories you save explicitly, and any belief you mark as shareable, are offered to the pool. Paired Cloud agents can then search it.

To turn the Second Brain off, set `SECOND_BRAIN_ENABLED=false`, or `memory.secondBrain.enabled: false` in `~/.mercury/mercury.yaml`. With it off, Mercury stops learning new beliefs and stops adding them to prompts.

## Beliefs, not a pile of facts

A belief has five parts:

- **The claim**, for example "prefers one command over many manual steps".
- **Evidence** for and against it.
- **Confidence**, which fades unless the belief keeps being true.
- **Context**: everywhere, one project, one channel or one domain.
- **Status**, covered below.

What you state yourself is confirmed straight away and does not fade. What Mercury infers from your behaviour starts as a candidate and fades unless it keeps being supported.

## Statuses

A belief moves through these statuses as evidence builds up:

| Status | Meaning |
|---|---|
| `candidate` | Inferred, and seen in only one session so far. Mercury is not sure yet. |
| `held` | Seen across two sessions. |
| `confirmed` | You stated it, or you confirmed it with `/memory confirm`. |
| `contested` | Disputed. Not used in prompts until you settle it. See "When two beliefs disagree". |
| `retired` | Confidence has faded below 0.35, and the belief was either contradicted or not seen for two half-lives. Also set when a correction replaces it, when it is merged into a duplicate, or when you settle a contest against it. Kept in the database, no longer used in prompts. |
| `forgotten` | You asked Mercury to forget it. No longer used. |

## How it learns

Learning runs at two speeds.

1. **After each turn.** A small extractor reads your message and what you did. It creates a new belief, adds evidence to an existing one, or does nothing.
2. **Every 60 minutes, and at shutdown.** When at least one session has new messages from you, a reflection pass reads your messages and simple statistics about how you work. It merges duplicates, flags contradictions and rewrites the short brief Mercury keeps about you.

Mercury's own replies are never a source for beliefs about you. At most, they can record what Mercury did.

## Confidence fades at different speeds

Each kind of belief has its own half-life: the time for its confidence to halve if nothing supports it again.

| Kind | Half-life |
|---|---|
| Fact, relationship | 1 year |
| Preference | 120 days |
| Goal, project | 90 days |
| Trait | 60 days |

Situations, such as what you are doing right now, have a half-life of about half a day. Episodes have a half-life of 30 days. Anything you state yourself or confirm does not fade.

A fact about where you work lasts far longer than a preference about this week's project.

## When two beliefs disagree

Mercury marks a belief `contested` in two cases:

- Two `held` beliefs on the same trait and context reach different levels, such as "wants terse replies" and "wants thorough replies".
- A `held` belief collects enough evidence against it. Mercury then asks whether it is still right.

Mercury asks about a contested belief at most once every 24 hours. Your answer settles it: `/memory settle <n> a` or `b` keeps one belief as confirmed and retires the other. `/memory contested` lists the disputed beliefs.

## What you see

When Mercury learns something that changes how it behaves, the reply ends with one line:

```text
☿ Noted: you'd rather I just run things here without asking. Say "forget that" to undo.
```

The main commands are:

| Command | What it does |
|---|---|
| `/memory learned` | What Mercury learned recently |
| `/memory beliefs` | What Mercury believes about you |
| `/memory contested` | Beliefs the evidence disputes |
| `/memory confirm <n>` | Mark a belief as true |
| `/memory correct <n> <what is true>` | Replace a belief with the correct statement |
| `/memory forget <n>` | Stop using a belief |
| `/forget <text>` or "forget that" | Forget the best match, or the belief in the last `☿ Noted` line |

In Mercury Desktop, the Brain view has five tabs: **Mind map**, **Themes**, **Graph**, **Memories** and **People**. The graph groups memories into people and topics, such as Goals and Projects.

## How it finds the right memory

*Recall by meaning, the budget-based count and `mercury doctor --memory` are in `main` and arrive with the next release. Mercury 1.5.5 recalls by keyword, up to 5 beliefs.*

Before each message, Mercury picks up to 8 beliefs that match it and puts them in the prompt, with their confidence and context. Beliefs that are only candidates are labelled as unverified. The number drops as your daily token budget fills: 8 while less than half is used, 5 from 50% to 85%, and 2 above 85%. With no daily budget set, it stays at 8. When you ask Mercury about yourself, it pulls up to 12 instead.

Matching uses keywords and, when embeddings are available, meaning. Meaning matching is what lets a question like "what was my deployment preference?" find a belief that says "prefers Docker over Kubernetes".

Mercury chooses an embedding provider in this order:

1. The provider named in `memory.embeddings.provider`, if you set one. It needs a base URL. Set `memory.embeddings.model` as well, unless the provider is OpenAI, OpenRouter or Gemini, which have default models.
2. Otherwise your chat provider, if it is OpenAI, OpenRouter or Gemini, matched by its address.
3. Otherwise a local Ollama you have turned on, using `nomic-embed-text` unless you set another model.

If you name a provider in `memory.embeddings.provider` and it cannot be used, recall stays keyword-only. Mercury does not fall back to the other options. Anthropic and DeepSeek have no embeddings of their own, so they use local Ollama when it is on. If none of these applies, recall is keyword-only. Embedding requests send belief text to that provider. With local Ollama, nothing leaves your machine.

Run `mercury doctor --memory` to see which mode your install is using.

## Second Brain isn't Mercury's personality

Mercury keeps identity and memory separate. The files in `~/.mercury/soul/`, such as `soul.md` and `persona.md`, define how Mercury behaves. The Second Brain stores what Mercury has learned about you. Switching models changes neither. For the idea behind this, read [the soul-driven AI agent](/blog/soul-driven-ai-agent).

## Staying in control

- `/memory forget <n>` stops Mercury using a belief.
- Pause and resume learning with the ⏸ Pause and ▶ Resume buttons in Telegram.
- Shared Learning, which is off by default, decides whether anything reaches the Cloud pool.
- Mercury never stores passwords, codes, API keys, tokens, or card and account numbers, even if you paste them.
- Mercury never infers personality type, health, religion, politics or sexuality. If you state one of these yourself, it is stored in your own words, never generalised.

## FAQ

**Where does Mercury store its memory?**
In `~/.mercury/memory/second-brain/second-brain.db`, a local SQLite file.

**Can I see what Mercury remembers?**
Yes. Use `/memory beliefs`, or the Memories tab in Mercury Desktop's Brain view.

**Can I stop Mercury using something it remembers?**
Yes. Use `/memory forget <n>`, or say "forget that" right after a `☿ Noted` line.

**Can I delete all of Mercury's memories?**
Yes. In Telegram's memory menu, the "Clear everything" button deletes every belief and its evidence.

**Does Mercury's memory stay local?**
The database does. The context of each prompt goes to your model provider as usual. Mercury Cloud is a separate service, and it only receives memories if you turn on Shared Learning.

**Does Mercury keep its memory when I change models?**
Yes. The database is not tied to a model. Changing the model changes what the model sees, not what is stored.

For every setting and command, see the [Second Brain reference](/docs/reference/second-brain). For how memory fits into the desktop app, see the [Mercury Desktop tour](/blog/mercury-desktop-tour).

## Sources

- [Mercury Cloud](https://mercuryagent.sh/docs/cloud/mercury-cloud): the shared memory pool.
- [The soul-driven AI agent](https://mercuryagent.sh/blog/soul-driven-ai-agent): identity kept separate from what Mercury learns about its owner.
- [Second Brain reference](https://mercuryagent.sh/docs/reference/second-brain): the database location and local SQLite storage.
- [Mercury Agent source code](https://github.com/cosmicstack-labs/mercury-agent): the belief rules, recall, embeddings and reflection behind this article, in `src/memory/beliefs.ts`, `src/memory/belief-budget.ts`, `src/memory/belief-vectors.ts`, `src/learning/extract.ts`, `src/learning/reflection.ts` and `src/learning/announce.ts`.
