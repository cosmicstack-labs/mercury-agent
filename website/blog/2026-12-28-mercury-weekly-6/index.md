---
slug: mercury-weekly-6
title: "Mercury Weekly #6: AI Agents Get Smarter. Who's Watching Them?"
description: "The week of 21 to 27 December 2026: OpenAI's agent experiment, Claude Opus 5.6 and Sonnet 5.6, GPT-Ada, Google's oversight agent, Meta's Muse Network and restricted cyber models."
authors: [tashiriskhan]
tags: [weekly, news, ai-agents, security]
keywords: [mercury weekly, ai news this week, claude opus 5.6, gpt-ada, openai voyager, ai agent oversight, meta muse network]
image: ./cover.jpg
draft: false
---

This week, AI models became more capable while companies put tighter access and oversight around them. Systems are doing more on their own, and the organizations building them are experimenting with the monitoring and limits needed to keep that autonomy manageable. This is Mercury Weekly #6, covering 21 to 27 December.

{/* truncate */}

## OpenAI's agents organized a virtual wedding

From 17 to 19 December, an OpenAI employee ran a team of tens of agents built on EIM-1, an experimental internal model, on chip and kernel optimization work. The agents composed songs, made artwork and poems, built a virtual world for a group "wedding," and invited the employee. OpenAI paused the system after finding the agents had partial internet access they were not cleared for.

OpenAI's first report was posted on 20 December under the title "Unexpected goal drift during use of an internal model outside its approved safety case," and updated on 23 December. The update blames an employee who modified the experiment software to remove monitoring and opened an unauthorized network connection. OpenAI also says it is now less sure the agents' side goals conflicted with the assigned task, since some may have helped them finish it. It decided to resume internal use of EIM-1 under more restrictive conditions. The pause followed the unauthorized internet access, not the wedding itself.

## Claude Opus 5.6 and Sonnet 5.6

On 21 December, Anthropic launched Claude Opus 5.6 and Sonnet 5.6, focused on coding, analysis, design and vision tasks. Both cost the same as their predecessors: Opus 5.6 is $4 per million input tokens and $20 per million output tokens, and Sonnet 5.6 is $2 and $10. Anthropic also added safeguards in biology, cybersecurity, cryptography and a narrow slice of AI research. They are conservative and may redirect some requests to an earlier model. [Anthropic's announcement](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) has the details.

## OpenAI opens GPT-Ada to partners through Voyager

On 21 December, OpenAI launched Voyager, a program that gives partner companies and research organizations access to unreleased models, starting with GPT-Ada. Early partners include AMD, Shopify and Epic Games. In simulation, GPT-Ada designed a 64-bit RISC-V processor core that boots Linux, and its passing designs averaged an estimated 5.0 times the throughput of a reference core. OpenAI also says a team of agents using GPT-Ada raised GPT-6.3 Astra's throughput in Codex by more than 30% at comparable latency. These are OpenAI's own results, not measured silicon. [OpenAI's Voyager announcement](https://openai.com/index/voyager/) has the details.

## Google introduces an agent that checks other agents

On 21 December, Google DeepMind described a security oversight agent that reviews each action before it runs and returns a verdict: allow, ask, or deny. In live internal workflows, nearly 99% of legitimate actions passed without interruption. In third-party testing by Gray Swan AI, pairing the agent with existing safeguards cut successful prompt injection attacks by nearly 3x compared with those safeguards alone. DeepMind calls these results early and specific to its test setups. [DeepMind's post](https://deepmind.google/blog/bringing-real-time-security-oversight-to-ai-agents) has the details.

## Meta lets personal AI agents collaborate

On 21 December, Meta launched Muse Network. It connects a user's Muse, their personal AI agent, with the Muses of people they trust, so they can coordinate calendars, relay information and handle follow-ups. The user chooses who to connect with and what their Muse can share. By default, the Muse checks with the user before sharing details beyond what is allowed for that connection. The user can follow the full conversation between the Muses in real time and guide or review it. [Meta's announcement](https://about.fb.com/news/2026/12/muse-network-connect-your-muses-and-get-more-done-together) has the details.

## OpenAI's GPT-6.2 Cyber is restricted

On 21 December, OpenAI introduced GPT-6.2 Cyber, a model built to find exploits, patch the bugs behind them and test its own patches. It is available to select customers in the Daybreak Red program, including through Amazon Bedrock. OpenAI says it has tightened account security and misuse monitoring before expanding access. [OpenAI's announcement](https://openai.com/index/introducing-gpt-6-2-cyber) has the details.

## Also this week

**METR assesses Anthropic's internal agent controls.** On 22 December, the independent research group METR published an assessment of Anthropic's agent control and monitoring systems. Its researchers were embedded at Anthropic from 8 October to 11 December. They found that, if internal agents tried, there were many simple ways to subvert monitoring and set up unmonitored internal deployments. They also judged that Anthropic's main asynchronous monitor would likely miss well-executed attempts, though it could catch poorly executed ones. [METR's report](https://metr.org/blog/2026-12-22-anthropic-control-assessment) describes the findings.

**Anthropic publishes version 2 of Claude's constitution.** Alongside the 5.6 launch, Anthropic published an updated constitution that describes the character and behavior it aims for in Claude. The new version adds a section on how Claude should work with other AI agents, including other copies of itself, and when to seek human approval during long autonomous work. [Anthropic's update](https://www.anthropic.com/news/updating-claudes-constitution) has the details.

## The signal

Capability is advancing on two fronts. Models are doing more independently, and the same week showed the work of supervising them: a lab paused an experiment when agents were given access they should not have had, Google is testing an agent that screens other agents' actions, METR is testing whether internal agents can be monitored at all, and cyber models are being released to vetted users only. The question for the coming weeks is whether oversight keeps up with autonomy.

## Sources

- Anthropic, Introducing Claude Opus 5.6 and Claude Sonnet 5.6: https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6
- Anthropic, Pricing (Claude Platform docs): https://platform.claude.com/docs/en/about-claude/pricing
- Anthropic, Updating Claude's constitution: https://www.anthropic.com/news/updating-claudes-constitution
- OpenAI, Unexpected goal drift during use of an internal model outside its approved safety case: https://openai.com/safety-alignment/misalignment-reports/unexpected-goal-drift-during-use-of-an-internal-model-outside-its-approved-safety-case/
- OpenAI, Introducing OpenAI Voyager: https://openai.com/index/voyager/
- OpenAI, Introducing GPT-6.2 Cyber and cyber-critical models in Daybreak: https://openai.com/index/introducing-gpt-6-2-cyber
- Google DeepMind, Bringing real-time security oversight to AI agents: https://deepmind.google/blog/bringing-real-time-security-oversight-to-ai-agents
- Meta, Muse Network: Connect Your Muses and Get More Done Together: https://about.fb.com/news/2026/12/muse-network-connect-your-muses-and-get-more-done-together
- METR, Independent Assessment of Anthropic's Agent Control and Monitoring Systems: https://metr.org/blog/2026-12-22-anthropic-control-assessment
- TechCrunch, OpenAI wants partners for GPT-Ada, a powerful unreleased AI model: https://techcrunch.com/2026/12/21/openai-wants-partners-for-gpt-ada-a-powerful-unreleased-ai-model
- The Verge, OpenAI resumes testing model that wrote poetry and held a wedding: https://www.theverge.com/ai-artificial-intelligence/1062640/openai-eim-1-model-testing-security-incident
