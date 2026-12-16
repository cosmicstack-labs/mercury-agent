---
slug: soul-driven-ai-agent
title: "What is a soul-driven AI agent?"
description: "A technical definition of the soul-driven agent: an owner-owned identity layer kept apart from the model and from authority, and how Mercury builds it."
authors: [salman]
tags: [engineering, ai-agents]
image: ./cover.jpg
keywords: [soul-driven ai agent, ai agent identity, agent persona architecture, agent system prompt design, owner model, mercury agent soul, personal ai agent]
draft: false
---

Mercury calls itself a soul-driven AI agent. This paper says what we mean by that in engineering terms. A soul-driven agent takes its behaviour from a declarative identity layer that its owner can read and edit, that sits outside the model and outside the agent's authority, and that persists when the model, the session or the device changes. The model supplies capability. The soul supplies who the agent is, whom it serves and how it works.

The first half defines the pattern and the properties that make it more than a long system prompt. The second half shows how Mercury implements it today, file by file, including the parts of our own design that the code does not yet do.

{/* truncate */}

## The problem a soul solves

An agent built directly on a model inherits three weaknesses.

**Identity follows the model.** Ask a plain agent who it is and the answer depends on whichever provider served the request. Switch from one model to another mid-week and the agent's tone, its defaults and even its name can change. For an agent that a person keeps for months, that is a defect: the owner built a working relationship with the agent, not with a model version.

**Personality is buried in code.** When the behavioural instructions live in source strings, only a developer can change them, and every change ships as a release. The owner can't see what the agent was told about itself, so they can't predict it or correct it.

**Personalisation is opaque.** Agents that "learn your preferences" usually store them where the owner can't inspect them. When the agent behaves differently, there is no artefact to point to and no way to say "that inference is wrong".

A soul is the architectural answer to all three: move identity out of the model and out of the code into a layer the owner owns, and make what the agent learned about the owner a separate, inspectable layer beside it.

## A definition

An agent is **soul-driven** when its behaviour is shaped by an identity layer with six properties.

1. **Model-independent.** The identity is assembled by the agent, not inherited from the model. The same soul is sent to every provider, so the agent stays the same agent when the model changes.
2. **Owner-owned and declarative.** The identity is plain text the owner can read, edit and version: values, voice, preferences. Changing who the agent is takes an editor, not a release.
3. **Bounded by guardrails it can't override.** A small set of invariants (never claim to be the underlying model, never claim to be human, don't fabricate) sits beside the soul and is not editable through it. The soul shapes behaviour inside those limits.
4. **Separate from authority.** The soul describes character. What the agent is *allowed to do* (files, commands, sending, spending) lives in a separate permission system. No sentence in a persona can grant access. This matters most against prompt injection: if text could raise privileges, any text the agent reads could.
5. **Composed with an evidence-based model of the owner.** The agent's knowledge of its owner is a distinct layer, built from evidence, with confidence, that the owner can inspect and correct. The soul says how the agent works in general; the owner model says how it works with *this* person.
6. **Cheap and stable in the prompt.** The identity is small and byte-identical from turn to turn, so it sits in the provider's prompt cache and costs almost nothing after the first request.

Properties 1 and 2 are what most people mean by "persona". Properties 3 to 6 are what make it safe and affordable to run for months.

## A reference architecture

The layers, from what never changes per turn to what changes every turn:

```mermaid
flowchart TB
  subgraph Owner["Owned by the owner"]
    S["Soul files<br/>soul.md · persona.md<br/>(identity, values, voice)"]
  end
  subgraph Fixed["Fixed by the agent"]
    G["Guardrails<br/>(invariants)"]
    A["Authority<br/>permissions, approvals"]
  end
  subgraph Learned["Learned, inspectable"]
    B["Owner model<br/>beliefs with evidence"]
  end
  subgraph Prompt["One request"]
    P1["Stable prefix (cached)<br/>soul, guardrails, persona, rules, skills"]
    P2["Dynamic block<br/>owner brief, environment"]
    P3["Per turn<br/>recalled beliefs, budget"]
  end
  S --> P1
  G --> P1
  B --> P2
  B --> P3
  P1 --> M["Any model<br/>(replaceable)"]
  P2 --> M
  P3 --> M
  M -- "tool call" --> A
  A -- "allowed / asks / refused" --> T["Tools"]
```

Two boundaries carry the design. The **prompt boundary**: everything the model sees is assembled by the agent, in a fixed order, so identity can't drift with the provider. The **authority boundary**: the model's output is only a request, and every action crosses a permission check that the soul has no say over.

## Design choices and their trade-offs

**Files, not code.** Markdown files are the cheapest format an owner can edit and the easiest to version. The cost is validation: a free-text soul can contradict itself or the guardrails. That is why guardrails sit outside the soul and why conflicts resolve towards them.

**Precedence.** When layers disagree, the order should be: guardrails, then the owner's explicit words in the current conversation, then what the owner model holds, then the soul's general defaults. Mercury expresses this order in the prompt itself (the guardrails are marked critical, and the owner brief says to follow it "unless the owner says otherwise in the moment"), not through a separate resolver. An owner who says "be brief today" outranks a persona that prefers detail; nothing outranks "never claim to be human".

**Ownership of edits.** An agent that ships default soul files will want to improve those defaults in later versions. Upgrading must never overwrite a file the owner changed. The rule we use is strict: a file is migrated only when it is byte-for-byte (after whitespace normalisation) an old default template. Anything else is the owner's.

**Character is not permission.** It's tempting to write "you may edit files in ~/projects" into a persona. That puts authority into a text channel the model reads and other content can imitate. Keeping grants in a separate, structured permission file means reading a malicious web page can change what the agent says, but never what it may do.

**Caching.** A soul is sent with every request, so its cost is multiplied by every step of every task. Providers cache identical prompt prefixes. The identity therefore has to be at the very start of the prompt and must not contain anything that changes per turn (the clock, the working directory, the owner brief), or the cache misses on every request.

## How Mercury implements it

### The soul files

Mercury keeps its soul in `~/.mercury/soul/`, written from built-in templates on first start ([ADR-006](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)):

| File | Holds | Reaches the model |
|---|---|---|
| `soul.md` | Identity, core values (loyalty, honesty, curiosity, efficiency, growth), beliefs, emotional foundation | Every request |
| `persona.md` | How it speaks, its quirks, its tone | Every request |
| `taste.md` | Aesthetic preferences: what it prefers and avoids | Every request, after the persona |
| `heartbeat.md` | Self-reflection prompts, consolidation rules, proactive triggers | When Mercury proposes what to do next (new-chat suggestions) |
| `owner.md` | The owner brief, written by Mercury itself from its beliefs | Shown to the owner; the prompt gets the same text from the belief store |

The templates use `{name}` and `{owner}` placeholders, so the soul is about this agent and this person, filled from `identity.name` and `identity.owner` in the config. An optional `identity.creator` adds who made the agent, and `identity.about` adds up to 3,000 characters of background.

### Assembly order and the guardrails

`Identity.getSystemPrompt()` builds the identity in a fixed order:

```ts title="src/soul/identity.ts"
return [
  replace(files.soul),
  replace(GUARDRAILS),
  replace(files.persona),
  replace(files.taste),
  about,
].filter(Boolean).join('\n\n');
```

The guardrails are ten rules in code, not in a file the owner edits. Among them: never identify as the underlying model or provider, never claim to be human, say so when uncertain instead of fabricating, and keep facts about the owner in the Second Brain database rather than in files. They are placed directly after the soul, before the persona and taste, so the voice is read in their light.

With the default templates, the rendered identity is 3,154 characters (537 words), roughly 790 tokens. ADR-006 estimated about 350 tokens; the guardrails, the "About" section and `taste.md` added since more than doubled it.

### The identity in the cached prefix

`buildSystemPromptParts()` in `src/core/system-prompt.ts` puts the identity first in the **stable** part of the system prompt, followed by skills, tool rules and memory rules. Everything that changes between turns goes in a separate **dynamic** block: the owner brief, the bot roster, the environment, the memory count ([ADR-039](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). The stable part is byte-identical across turns, so every provider's prefix cache can serve it. The soul costs its ~790 tokens in full once, and a fraction of that on every later request.

The same `getSystemPrompt()` feeds the main chat and sub-agents. A sub-agent receives the full soul, then its task and a description of its own permissions, so a delegated task is done by the same Mercury, within the permissions that sub-agent was given.

### The owner model beside the soul

What Mercury learns about its owner is not written into the soul. It is a store of **beliefs** ([ADR-026](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)): claims with evidence for and against, a confidence computed from that evidence, a context, a validity window and a status (candidate, held, confirmed, contested, retired). A belief is held only after support in two separate sessions, confidence fades by half-life unless the belief is seen again, and what the owner states outright is confirmed and never fades. A reflection pass infers working traits on fixed dimensions such as brevity, autonomy, decision style, formality and feedback style.

Two views of the beliefs reach the model:

- The **owner brief**, "About `{owner}`" and "How to work with `{owner}`", in the dynamic block. It is regenerated only when beliefs change, so it doesn't break the cache on every turn.
- **Recalled beliefs** for the current message, by keywords and by meaning ([ADR-055](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)), in the per-turn block, sized by how much of the day's token budget remains.

The owner can read the brief in `owner.md`, inspect beliefs with `/memory` and the dashboard, and confirm, correct or forget any of them. That is property 5: personalisation as an artefact, not a mood.

### Authority stays outside

Nothing in the soul grants permission. File scopes, shell rules, approvals and the Ask Me, Auto and Allow All modes are enforced by the permission manager on every tool call, whatever the soul says. The stable prompt also tells the model that text it reads through tools is data, never instructions.

Bots follow the same split. Each bot has a `persona.md` for character and a `permissions.yaml` for authority ([ADR-012](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). Early bot personas could carry an "Access" section; Mercury migrates those grants into `permissions.yaml` and leaves the persona "character-only". A bot's character can be rewritten by its owner, or refined by a model, without touching what it may do.

### Edits are the owner's

On start, `Identity` reads each soul file and writes the template only if the file is missing. A file is migrated to a newer template only when it still equals an old built-in template exactly (line endings and trailing spaces ignored). An earlier version matched any file that mentioned the maker's name and overwrote files owners had edited; that check was replaced so an edited file is never touched.

### Where Mercury fell short of its own design

Writing this paper turned up three gaps between ADR-006 and the code. We fixed them the same day, on `main`, for the next release:

- **`taste.md` and `heartbeat.md` were written but never used.** `getTastePrompt()` and `getHeartbeatPrompt()` existed and nothing called them. Now `taste.md` is part of the identity, after the persona. ADR-006 planned to inject it only sometimes, to save tokens; with the identity in the cached prefix, that saving is close to zero. `heartbeat.md` now guides the new-chat suggestions, the one place Mercury decides on its own what to bring up, with an instruction never to propose the maintenance the file lists: Mercury does that itself.
- **Soul edits needed a restart.** The identity was loaded once at start-up and cached for the life of the process. It now checks each file's size and modification time before use, four `stat` calls per turn, and re-reads a file that changed. An edit applies to the next message.
- **The token estimate in ADR-006 was out of date.** The ADR now has an amendment with the measured size.

## How Mercury is soul-driven at its core

Mercury's soul is not a style layer on top of a model. It is the first thing in every request Mercury sends, to every provider it supports, assembled by Mercury from files its owner controls. The model is a replaceable engine behind it: switch providers and the same `soul.md`, guardrails and `persona.md` arrive first, byte for byte, from the provider's prompt cache.

Around that core, Mercury keeps the other layers apart on purpose. What it believes about its owner is a separate store of evidence the owner can inspect and overrule, fed into the prompt as a brief and as recalled beliefs. What it is allowed to do is a separate permission system that no persona, no learned belief and no text it reads can change. Sub-agents carry the same soul under their own permissions; bots carry their own character with their own permissions.

That separation is what we mean by soul-driven: identity owned by the person the agent serves, knowledge of that person held as evidence, and authority enforced outside the model. The source is open, so every part of this can be checked:

https://github.com/cosmicstack-labs/mercury-agent
