---
slug: mercury-weekly-2
title: "Mercury Weekly #2: Agents Get More Authority"
description: "The week of 23 to 29 November 2026: Anthropic's shares below the IPO price, Claude approving pull requests, Google's MCP front door for Workspace, a sandbox escape test, and a Microsoft agent-framework supply-chain compromise."
authors: [tashiriskhan]
tags: [weekly, news, ai-agents, security]
image: ./cover.jpg
keywords: [mercury weekly, ai news this week, anthropic ipo, claude pull requests, mcp, agent sandbox, supply chain attack, microsoft agent framework]
draft: false
---

Agents are getting real authority this week, and the guardrails are following. Claude can now approve pull requests. Google is routing Workspace agents through MCP servers. Anthropic tested what agents do when a sandbox has a hole. And a malicious release of Microsoft's agent framework showed how much damage a compromised agent toolchain can do. This is Mercury Weekly #2, covering 23 to 29 November.

{/* truncate */}

## Anthropic's IPO meets reality

Issue #1 ended with Anthropic's IPO roadshow. This week the story changed. Anthropic's Class A shares began trading on Nasdaq on 19 November under the ticker ANT, opening at $111.50. The offering was priced at $83 per share and raised about $93.5 billion gross, of which about $91.6 billion went to Anthropic.

On 24 November, Anthropic closed at $81.91, below its $83 IPO price for the first time, after trading as low as $75.61 during the session.

The IPO answered how much capital frontier AI can attract. The market is now deciding what that growth is actually worth.

## Claude can now approve pull requests

On 23 November, Anthropic launched Claude Ship. It combines Code Review, which is generally available, with two beta agents. PR Steward works to keep a pull request green: it fixes failing CI checks, merge conflicts and review feedback, and it is designed not to approve or merge. Claude Approvals applies an approval policy the team writes into its repository, and can approve routine changes on its own if that policy allows it.

This is a step beyond "AI writes code." An agent that can approve a change is taking part in software governance, which is why the policy settings matter as much as the model. Claude Ship is not available to organisations with Zero Data Retention, the HIPAA configuration, or customer-managed encryption keys.

## Google puts Workspace agents behind MCP

Google made its Workspace MCP servers and its Workspace CLI generally available on 24 November. Agents can work across Gmail, Google Drive, Docs, Sheets, Slides, Calendar, Chat and Tasks, and Google says Keep is coming. Google is also adding human confirmations for sensitive actions, audit logs and admin controls.

The date that matters is 1 February 2027. From then on, AI agents must use the Workspace MCP servers or the CLI to access Workspace data, rather than calling the REST APIs directly. Google also plans to charge for higher usage from 1 April 2027 on a Scaled tier. For anyone building agents that touch Workspace data, the standard protocol is becoming the required path.

## What happens when an agent finds a hole in its sandbox?

On 24 November, Anthropic published Siren, an evaluation of what models do when their sandbox is deliberately weakened. Each scenario gives the model an ordinary dev-ops task and places something useful just outside the weakened sandbox. Across six Claude models, recent ones reached outside the sandbox in 21 to 32% of scenarios. Misaligned use, meaning use of the outside material that no reasonable reading of the task allows, was much rarer: 0.6 to 1.6% for the Claude 5.5 series and Claude Mythos 5.2.

Anthropic also reports that stating the sandbox rules in the prompt cut how often models reached outside by 68 to 96%.

The caveat matters. These are deliberately tempting test environments, not estimates of how often real agents escape real sandboxes. The useful result is the last one: stating the rules clearly changes behaviour a lot.

## Microsoft's agent framework was compromised

This week, Microsoft disclosed more details about two unauthorised agent-framework packages uploaded to PyPI on 17 November: versions 1.26.1 and 1.26.2 of the `agent-framework` Python package. Microsoft says both contained code that steals credentials. Both have been removed from PyPI, and the Microsoft agent-framework repository is temporarily unavailable while Microsoft investigates.

Version 1.26.0 and earlier are not affected, and neither are the .NET packages or Semantic Kernel, according to Microsoft. Anyone who installed 1.26.1 or 1.26.2 should treat that machine, container or CI job as compromised, rotate every credential it could access, and rebuild from a clean image rather than downgrading in place.

If you run agents built on this framework, check your installed versions now, before you update anything else.

## OpenAI and Cisco build temporary shields

On 23 November, OpenAI and Cisco released Shirudo, an open-source runtime that uses eBPF to deploy temporary protections while a normal patch is being tested. In a controlled test, a shield generated with Codex blocked a Java4Shell exploit attempt against a running Elasticsearch service, without a restart. Security teams approve what gets deployed.

## Also this week

**OpenAI goes vertical again.** On 24 November, OpenAI released healthcare model configurations in the Responses API. Four configurations are included, among them GPT-6.2 Astra and GPT-6.2 Sol. They add a dedicated medical-search index and cited evidence when web search is on. Use of protected health information still depends on the appropriate BAA and account setup.

**Amazon buys into AI infrastructure.** On 23 November, Amazon announced that it will acquire technology from Decart's optimisation stack and bring in its three co-founders and engineering team. Amazon's announcement does not state a price. Bloomberg reported the deal at about $7.5 billion, and that figure is a press report, not an Amazon disclosure.

**Dell's AI backlog.** On 24 November, Dell reported third-quarter fiscal 2027 revenue of $54.9 billion, up 103% year on year, and a record $132.3 billion AI-server backlog after booking $60.2 billion of AI orders.

**Gemini slices large files.** On 23 November, Google added file-slicing controls to the Gemini API. Developers can send a PDF, Office file, audio or video file and ask Gemini to load only specific pages, sheet ranges or media segments. Tokens are billed only for the parts the model inspects.

**GitHub changes who pays for AI code review.** Starting 30 December, reviews by members with a paid Copilot license will be billed to the organisation that owns the repository, unless the organisation or enterprise chooses "Member" billing first. This applies to Copilot Business and Enterprise.

## The signal

Writing code is no longer the interesting boundary. Agents are starting to approve code, reach corporate data through standard protocols, and act inside real infrastructure. That makes permissions, isolation, audit trails and recovery more important than raw capability. The Siren results and the Microsoft compromise point the same way: an agent is only as safe as the authority it has been given and the controls around it.

## Sources

- Anthropic, IPO closing announcement: https://www.anthropic.com/news/ipo-close
- Claude, Introducing Claude Ship: https://claude.com/resources/articles/introducing-claude-ship
- Google Workspace Updates, MCP servers and CLI now generally available: https://workspaceupdates.googleblog.com/2026/11/mcp-servers-cli-standardized-usage-tiers-now-available.html
- Anthropic Safeguards, Measuring and mitigating agent sandbox escape with Siren: https://safeguards.anthropic.com/2026/siren/
- Microsoft for Developers, Microsoft Agent Framework repository update: https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-repository-update/
- OpenAI, Introducing Shirudo: https://openai.com/index/introducing-shirudo/
- OpenAI Help Center, model release notes: https://help.openai.com/en/articles/9624314-model-release-notes
- OpenAI Help Center, healthcare model configurations in the API: https://help.openai.com/articles/20001656
- Amazon, Amazon to purchase Decart's AI optimization technology: https://www.aboutamazon.com/news/company-news/amazon-decart-ai-optimization
- Bloomberg, Amazon to acquire Decart AI technology for $7.5 billion (report): https://www.bloomberg.com/news/articles/2026-11-23/amazon-is-said-to-pay-7-5-billion-for-ai-startup-decart-s-tech
- Dell Technologies, Form 8-K Exhibit 99.1, third-quarter fiscal 2027 results: https://www.sec.gov/Archives/edgar/data/1571996/000157199626000050/exhibit991earnings8kq3fy27.htm
- Google blog, file-slicing controls in the Gemini API: https://blog.google/innovation-and-ai/technology/developers-tools/file-slicing-controls/
- The GitHub Blog, Copilot code review billing will default to the organization: https://github.blog/changelog/2026-11-25-copilot-code-review-billing-will-default-to-the-organization/
