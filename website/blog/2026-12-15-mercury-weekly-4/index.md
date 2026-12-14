---
slug: mercury-weekly-4
title: "Mercury Weekly #4: Context Gets Portable, Agents Persist"
description: "The week of 7 to 13 December 2026: an interoperable context letter, GPT-6.3 Astra's persistent mode, Claude Duet out of preview and Gemini Agent minis."
authors: [tashiriskhan]
tags: [weekly, news, ai-agents]
image: ./cover.jpg
keywords: [mercury weekly, ai news this week, interoperable context, gpt-6.3 astra, claude duet, gemini agent, minis]
draft: false
---

This week, the stack around agents started to loosen. Four companies published a plan for moving agent context between tools, at least on paper. OpenAI's GPT-6.3 Astra can now work on one task for hours, sometimes more than a day. Claude Duet and Gemini Agent moved further into everyday mail, calendars, documents and team chats. This is Mercury Weekly #4, covering 7 to 13 December 2026.

{/* truncate */}

## Context starts to travel

On 7 December, OpenAI, Microsoft, NVIDIA and Notion published a letter on "interoperable context": the idea that skills, plugins, instructions and shared knowledge bases should be usable across the AI tools people choose. The letter names existing work it builds on: MCP, AGENTS.md, Agent Skills and Agent Plugins. It also says conversation histories, memories and personalisation can stay private within an agent or platform.

The letter is a statement of intent. It names no new specification and no deadline, and it invites other companies to join a working group. Treat it as a direction, not a standard anyone can implement yet.

## GPT-6.3 Astra: persistent mode

On 11 December, OpenAI launched GPT-6.3 Astra with native audio and video understanding. It also introduced persistent mode in Codex and the Responses API. The API version is in beta.

OpenAI's persistent reasoning guide says Astra can work on a task for up to 24 hours, and that 24 hours is the only deadline the API accepts. OpenAI's announcement says it can sometimes run for more than a day. These two statements do not match exactly, so we report both.

In OpenAI's own test, Astra in persistent mode scored 78.5% on a set of difficult mathematical research problems that were open when first posed. It had up to 24 hours per problem. At max effort it scored 67.3%. OpenAI also lists API pricing of $8 per million input tokens and $40 per million output tokens, unchanged from GPT-6.2 Astra.

## Claude Duet leaves research preview

On 10 December, Anthropic took Claude Duet out of research preview. Duet is a proactive agent that checks connected tools such as email and calendar, and picks up tasks without waiting to be asked. It checks with the user before important actions, such as sending an email or making a purchase.

Anthropic says it is available on Pro, Max, Ultra and Team plans, with no waitlist. It is not yet available in the EEA, the UK or Switzerland. On Team plans it switches on 17 December.

## Gemini Agent and minis

On 9 December, according to CNBC, Google began a global rollout of its Gemini Agent across Google Workspace. It also introduced "minis", specialised agents built for a function, a role or an ongoing project, either private to one person or shared with a team.

Team minis get their own verified Workspace account, email address, Drive storage and calendar. A new team mini starts with no access to private data and sees only what is shared with it. Google says minis are rolling out in preview, starting with team minis. CNBC reports that minis also work across Microsoft 365 and Slack.

## Also this week

**GitHub Copilot lets the model write its own tool-call programs.** On 10 December, GitHub opened programmatic tool calling in public preview across Copilot CLI, the Copilot app, Visual Studio Code and the Copilot SDK. It is off by default during the preview. The model can write a short JavaScript program that chains dependent tool calls, loops over items and filters large outputs before returning a result. GitHub says the programs have no direct access to the filesystem, network or shell outside Copilot's own tools, and that normal permission prompts still apply.

**Codex in a .NET vulnerability response.** On 8 December, OpenAI described how Searchlight Cyber used Codex and OpenAI's Daybreak models to find a chain of .NET logic flaws, called NemesIIS, shared by Microsoft Exchange Server and SharePoint Server. On the Exchange server OpenAI tested, an attacker could run code without signing in. On the SharePoint server it tested, that required an account that could edit site content. While Microsoft built a patch, OpenAI used Codex to design and test temporary protections. Microsoft's update indicates the flaw extends beyond Exchange and SharePoint, so anyone running .NET Framework should check where it is installed and apply Microsoft's update.

**Anthropic's social-science trial.** Anthropic published the results of a six-month randomised trial with quantitative social scientists. Of the researchers who had not used coding agents, 400 were randomly given Claude Code access and 560 formed the control group. The treated group started 14% more empirical projects but did not submit or post significantly more papers. Thirty-one per cent of the treated group later paid for Claude Max, against 14% of controls. Participants said finding data and writing were bigger obstacles than coding.

**Google's speech-to-text models.** On 10 December, Google launched Gemini Transcribe Live 1 and Gemini Transcribe 1. Live is built for real-time voice agents and noisy phone lines. Transcribe 1 handles recordings up to eight hours long. Both accept up to 1,000 custom terms for specialist vocabulary.

**Nano Banana 3.** On 8 December, Google released Nano Banana 3, an image model that can isolate a single object, split an image into editable layers and create transparent backgrounds. It also keeps characters and layouts more consistent across multi-turn edits.

**Kyutai's MIRAGE.** On 8 December, Kyutai published MIRAGE, a family of streaming video models from 0.8B to 9B parameters. The models decide when to speak and when to stay silent. According to the paper, they keep memory low over long streams by attending to each frame as it arrives, without storing image tokens in the KV cache. The authors say MIRAGE sets a new state of the art among streaming models on proactive and temporal grounding benchmarks. These are the authors' own results.

**Amazon's FAR-1 Navigation.** Amazon FAR published FAR-1 Navigation, which it calls a state-of-the-art navigation model across 10 benchmarks. They cover point goals, images, objects, human tracking and language instructions. Amazon reports 76.0% mean success after fine-tuning, with 4.5 trillion pre-training tokens, up from 71.2% at 0.05 trillion. These are Amazon's own figures.

**LoopMax.** A preprint submitted on 7 December proposes LoopMax, a speculative decoding method for looped Transformers. The authors report a 9.9× average decoding speedup across three looped transformers and seven benchmarks. These are the paper's figures, not independent results.

**ReEmbody.** Another preprint from 7 December describes turning demonstrations recorded on one robot into training data for a differently configured robot, without collecting new demonstrations for the target. The authors report 78.3–85.0% mean success on three tasks across two real robots, without further real-world training.

**Hancom Agentic OS.** On 8 December, Hancom said it had launched a beta of Agentic OS, which connects AI agents to existing company systems such as groupware, ERP and email. Hancom reports that a proof of concept with the Korea Coast Guard cut a 30-day task to 60 minutes. It is expanding proofs of concept to private companies ahead of an official release. These are Hancom's own figures.

**Alpöge's abc claim (unverified).** Anthropic mathematician Levent Alpöge says he and a colleague used Claude to prove the abc conjecture and related results. So far he has posted 41 Lean files of theorem statements with `sorry` placeholders, not proofs, according to MACCUS. Sysnote reports that all 41 compile, which shows the statements type-check, not that they are proved. This is a personal claim, not an Anthropic result, and we have not verified it.

## The signal

Last week was about the stack around agents. This week, the agents started to move between tools, work for longer and take on continuous work. The questions stay the same: who approves an action, what the agent can reach, and whether the controls hold when a task runs for a day. Anthropic's trial is a useful check on the hype. Starting more projects is not the same as finishing more papers.

## Sources

- The Verge, Nvidia, Microsoft, and OpenAI team up to connect AI agents, 7 Dec 2026: https://www.theverge.com/ai-artificial-intelligence/1051371/nvidia-microsoft-openai-ai-agents-connect
- Interoperable Context, official letter, 7 Dec 2026: https://interoperable-context.org/en/letter
- OpenAI, Introducing GPT-6.3 Astra: https://openai.com/index/introducing-gpt-6-3-astra/
- OpenAI Developer Community, Introducing GPT-6.3 Astra with persistent mode, 11 Dec 2026: https://community.openai.com/t/introducing-gpt-6-3-astra-with-stronger-coding-native-audio-and-video-understanding-and-persistent-mode/1429732
- OpenAI, Persistent reasoning documentation: https://developers.openai.com/api/docs/guides/persistent-reasoning
- Claude, Claude Duet is out of research preview, 10 Dec 2026: https://claude.com/changelog/claude-duet-out-of-research-preview
- Google Workspace Blog, Gemini Agent and minis in Google Workspace, 10 Dec 2026: https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace
- CNBC, Google rolls out Gemini 'minis' AI agent co-workers, 9 Dec 2026: https://www.cnbc.com/2026/12/09/google-gemini-minis-ai-agents.html
- GitHub Changelog, Programmatic tool calling in GitHub Copilot, 10 Dec 2026: https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/
- OpenAI, Scaling a coordinated response to critical vulnerabilities, 8 Dec 2026: https://openai.com/index/vulnerability-response-with-ai/
- Anthropic, Can coding agents accelerate social science?: https://www.anthropic.com/research/social-science-rct
- Google Blog, Gemini Transcribe 1, 10 Dec 2026: https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-transcribe-1/
- Google Blog, Introducing Nano Banana 3, 8 Dec 2026: https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/
- Kyutai, MIRAGE: Unlocking Proactive Video Understanding from Image Streams, 8 Dec 2026: https://kyutai.org/blog/2026-12-08-mirage/
- arXiv, MIRAGE: Unlocking Proactive Video Understanding from Image Streams, submitted 7 Dec 2026: https://arxiv.org/abs/2612.11602
- Amazon FAR, FAR-1 Navigation: an open-world generalist navigator: https://far.amazon/blog/far-1-navigation/
- arXiv, LoopMax: Aggressive Speculative Decoding for Looped Transformers, submitted 7 Dec 2026: https://arxiv.org/abs/2612.11533
- arXiv, ReEmbody: Cross-Embodiment Robot Learning via Zero-Shot Data Transfer, submitted 7 Dec 2026: https://arxiv.org/abs/2612.11007
- DigitalToday, Hancom launches agentic OS beta, expands PoC from public to private firms, 8 Dec 2026: https://www.digitaltoday.co.kr/en/view/136205/hancom-launches-agentic-os-beta-expands-poc-from-public-to-private-firms
- CHOSUNBIZ, Hancom launches beta of enterprise AI platform Agentic OS, 8 Dec 2026: https://biz.chosun.com/en/en-it/2026/12/08/JINGLKD25NALRFQGT3DR4T52PE/
- MACCUS, Levent Alpöge claims an abc conjecture proof made with Claude, 8 Dec 2026: https://maccus.fr/en/abc-conjecture-claude/
- Sysnote, Levent Alpöge claims abc and Vojta with Claude: 41 Lean statements, no proofs yet, 8 Dec 2026: https://sysnote.net/news/levent-alpoge-claims-abc-and-vojta-with-claude-41-lean-statements-no-proofs-yet
