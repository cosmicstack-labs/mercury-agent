---
slug: mercury-weekly-3
title: "Mercury Weekly #3: The Agent Stack Gets Real"
description: "The week of 30 November to 6 December 2026: AWS's agent operating layer, OpenAI's always-on dots, Gemini API changes to agent rules and tools mid-conversation, Microsoft's durable agent execution, a post-quantum warning from OpenAI and Anthropic, and NVIDIA's agent security runtime."
authors: [tashiriskhan]
tags: [weekly, news, ai-agents, security]
image: ./cover.jpg
keywords: [mercury weekly, ai news this week, aws agents, openai dots, gemini api, durable agents, post-quantum cryptography, nvidia openshell]
draft: false
---

Agents are becoming infrastructure this week, not just features. AWS shipped an agent operating layer. OpenAI moved always-on agents toward ordinary users. Google let developers change an agent's rules and tools mid-conversation. Microsoft made agent work survive crashes. NVIDIA started building the security runtime around agents. This is Mercury Weekly #3, covering 30 November to 6 December.

{/* truncate */}

## AWS builds an operating layer for agents

At re:Invent, AWS launched Amazon Ergo 1.0, AWS Greenlight, agent identities through IAM, smarter Bedrock routing and more granular cost controls.

Ergo is an open-weight model with a 1M-token context window. AWS lists it as a 1.1T-parameter mixture-of-experts model with 55B parameters active per token.

Greenlight is the detail to watch. Its policies are enforced outside the agent, so a wrong decision by the model does not automatically override company rules. Greenlight is in preview, not general release. Agents also get their own IAM identities, which means they can be audited and permissioned like any other workload.

## OpenAI brings always-on agents to Plus

On 2 December, OpenAI expanded dots to ChatGPT Plus and to more markets and plans. Dots can keep working between conversations, run on their own cloud computer, connect to apps, monitor ongoing work and report back later.

OpenAI also added an Activity view. With approval, dots can sign in to supported websites using saved credentials. That last feature is the one to read carefully: a persistent agent that holds logins is a larger trust decision than a chatbot that answers questions.

## Google lets agent rules and tools change mid-conversation

On 3 December, the Gemini API added preview support for changing system instructions and available function tools while a conversation is running. Developers can add or remove function tools and change rules without discarding the existing prompt cache. Google's examples include a deployment freeze and a tool swap.

Only function tools can be changed this way, not MCP tools. Google is clear that actual authorisation must still happen on the backend. The change makes an agent's instructions and tools adjustable in the middle of a conversation, but enforcement has to live on the server, not in the prompt.

## Microsoft makes agent execution durable

Microsoft's Durable Task extension for Agent Framework has reached general availability across .NET and Python. It stores execution progress outside the worker process, so an agent can recover from a restart, or wait for external input, without starting the whole workflow again.

Microsoft separates conversation history from the record that work was completed, so completed turns are not re-run on retry. The limit matters: a tool that creates something before its turn is saved still needs its own idempotency check. Durable state helps, but it does not make every side effect safe to repeat.

## OpenAI and Anthropic report weaknesses in cryptography

On 5 December, OpenAI and Anthropic disclosed that their researchers independently found previously unknown mathematical weaknesses in some cryptography used online, while testing unreleased models. Both labs say the weaknesses are not an immediate public threat and do not affect NIST's post-quantum standards.

Both companies are bringing forward their own post-quantum migration to the first half of 2027, with critical systems earlier.

This is separate from the broader industry post-quantum statement published on 2 December, which was signed by a group of companies including Amazon, Anthropic, Apple, Google, Microsoft and OpenAI.

This is the most dramatic headline of the week, but it is a warning about the timeline, not a break in encryption today.

## NVIDIA builds the security layer around agents

On 1 December, NVIDIA announced verified agent skills, a new Vera RTX PRO Server for agent workloads, and wider adoption of its OpenShell secure runtime. NVIDIA says verified skills improved tool-use accuracy by 60% in its own testing. Those are the company's figures, not independent benchmarks.

OpenShell is the more important piece. NVIDIA says companies including CrowdStrike, Palantir and ServiceNow have adopted it, and that Anthropic is among the companies working with NVIDIA around OpenShell. Treating agent isolation and governance as shared infrastructure is a sign of where the market expects agent risk to be handled.

## Also this week

**Perplexity and Amazon go back to court.** A federal judge dismissed some of Amazon's claims against Perplexity's shopping agents. The claims over the desktop Comet browser were dismissed, but a claim over the iPhone shopping assistant can proceed. The case is increasingly about one question: when an AI agent acts for a user, whose access is it?

**Gemini gets more real-time.** On 2 December, Google launched Gemini 4 Live and Live Translate, supporting more than 70 languages and over 2,000 expressive voices, with lower latency and proactive video capabilities. It is a voice and video launch rather than agent infrastructure.

**OpenAI connects dots to Salesforce.** The updated Salesforce plugin lets teams delegate ongoing sales and marketing work to dots while keeping Salesforce's permissions, business rules and approval flows.

**Google DeepMind automates citation checking.** New Antigravity workflows extract scientific data and verify citations across batches of papers. Google's benchmark covered 1,036 papers across 12 expert-curated datasets. These are Google's results, not independent evaluations, but citation checking is a useful tool for anyone who writes from research.

## The signal

Last week was about agents getting more authority. This week was about the machinery that has to support that authority: persistent execution, identity, permissions, routing, cost controls and isolation. The model is becoming one component of the agent stack. The harder problem is everything around it: what the agent can access, what survives when it fails, who controls its actions, and where those actions are allowed to happen.

## Sources

- AWS News Blog, AWS builds for more ambitious agents: https://aws.amazon.com/blogs/aws/aws-builds-for-more-ambitious-agents/
- OpenAI, Bringing dots to more people in ChatGPT: https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/
- Google blog, Mid-conversation instructions and tool changes in the Gemini API: https://blog.google/innovation-and-ai/technology/developers-tools/gemini-api-mid-conversation-updates/
- Microsoft Agent Framework blog, Engineering durable AI agents for production: https://devblogs.microsoft.com/agent-framework/engineering-durable-ai-agents-for-production-design-decisions-behind-ga/
- Anthropic, Joint statement on cryptography: https://www.anthropic.com/news/joint-statement-cryptography
- Anthropic, Joint statement on post-quantum cryptography: https://www.anthropic.com/news/joint-statement-post-quantum-cryptography
- NVIDIA Newsroom, NVIDIA and US technology leaders make agents faster and safer: https://nvidianews.nvidia.com/news/nvidia-and-us-technology-leaders-make-agents-faster-and-safer
- Hugging Face, Amazon-FMR/Ergo: https://huggingface.co/Amazon-FMR/Ergo
- Reuters, Perplexity fends off some claims in Amazon lawsuit over AI shopping agents: https://www.reuters.com/legal/government/perplexity-fends-off-some-claims-amazon-lawsuit-over-ai-shopping-agents-2026-12-01/
- Google blog, Gemini 4 Live and Live Translate: https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-live-gemini-4-live-translate/
- OpenAI, Expanding our Salesforce partnership: https://openai.com/index/expanding-our-salesforce-partnership/
- Google DeepMind, Scientific data curation and citation verification with Google Antigravity: https://deepmind.google/blog/scientific-data-curation-citation-verification-with-google-antigravity/
