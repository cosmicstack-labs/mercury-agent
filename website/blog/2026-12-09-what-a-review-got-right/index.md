---
slug: what-a-review-got-right
title: "What a harsh review of Mercury's memory got right"
description: "A May review read Mercury's source and found a dozen real faults in memory, tests and permissions. Here is each claim, what was true, and what we changed."
authors: [salman]
tags: [engineering, security]
image: ./cover.jpg
keywords: [mercury agent review, ai agent memory, semantic memory retrieval, agent memory design, mercury agent second brain, open source ai agent]
draft: false
---

On 1 May an engineer on Zhihu published [a long teardown of Mercury](https://zhuanlan.zhihu.com/p/2033478469225551479). The title promises to strip it "bare", and it does. The author read the source from top to bottom and concluded that the gap between our marketing and our code was "big enough to park an aircraft carrier in".

I read it this week. Most of it was correct when it was written. Mercury was eleven days old, and we were calling it "OpenClaw + Hermes, perfected". This post goes through every concrete claim, says what was true, and links what changed. Two of the claims were still true until this week, and the most important one, that memory recall was keyword matching dressed up in better words, was the last to fall.

{/* truncate */}

## The memory system

The review's core argument: memory quality rests on extraction, extraction rested on the model grading itself, and so everything ranked and merged on top of it had no solid footing.

| The review said | Was it true? | Now |
|---|---|---|
| The model grades its own memories' confidence, with nothing outside to check it | Yes | Confidence comes from counted evidence for and against a belief. A belief is only held after support in two separate sessions, and it fades by half-life unless it's seen again ([ADR-026](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). |
| When the model's JSON didn't parse, each line was saved with a made-up 0.75 confidence | Yes | Anything that isn't a valid JSON array of operations is discarded. There is no prose fallback. The upgrade that moved memories into beliefs detects rows of exactly that shape and quarantines them, with a Restore button, instead of carrying them over. |
| Below 800 tokens of budget, extraction silently returned | Yes | It still skips when the day's budget is nearly spent (now under 1,200 tokens), but it says so in the log. |
| "Structured retrieval" is FTS5 keyword matching, and relevance weighs only 10% | Yes | Keyword results are now ordered by relevance (`bm25`), and recall also searches by meaning. See below. |
| Only the top 10 FTS results reach the ranking | Yes | The keyword search fetches three times what it returns, and the meaning search runs alongside it. |
| Conflicts are decided on confidence alone, and the loser is deleted with no history | Yes | Nothing is deleted. A replaced belief is retired, linked to the one that replaced it, and keeps its evidence. |
| Duplicates are found by splitting on spaces: "prefers TypeScript" and "loves TypeScript" don't merge | Yes | Claims are compared on stemmed words with synonyms collapsed ("likes", "prefers") and negation respected. |
| Cleanup only touched `last_seen_at > 0`, so memories never recalled lived forever | Yes | Beliefs decay by half-life and retire. The old cleanup code had stopped running and has been removed. |
| Injection is hard-coded to 5 memories and 900 characters | Yes | In chat it now follows the day's budget: 8 memories, 5 past half the budget, 2 near the end. Bots still use 5 and 900. |

The review's example is the one I keep thinking about. You ask "what was my preference about deployment?" and the database holds "User prefers Docker over Kubernetes". The two share almost no words, so keyword search can't connect them.

That was still true until this week. Each belief now gets an embedding from the provider you already chat with, or from a local Ollama, and recall merges the keyword list with the beliefs nearest in meaning ([ADR-055](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). We measured it with a real model, `nomic-embed-text` running locally, on 10 beliefs and 10 questions deliberately worded differently from them:

| Recall | Questions answered with the right belief |
|---|---|
| Keywords only (before) | 1 of 10 |
| Keywords and meaning (now) | 10 of 10, each as the top result, about 17 ms a question |

The measurement also caught a mistake of ours. Our cut-off for "related" was a fixed similarity of 0.3, and this model scores unrelated sentences between 0.3 and 0.45, so every belief passed. A belief now also has to stand out for the question: at least the mean plus 1.5 standard deviations of that question's scores. On 12 beliefs that kept the right answer in 10 of 10 cases and let 4 beliefs through across 5 unrelated questions, where before it would have let through all 12 every time.

The review also said memory quality depends on the model, and that we never discussed it. True. Extraction and reflection can now run on a different provider from chat (`memory.learning.provider`), and the docs say plainly that a free-tier model learns badly.

## Engineering quality

| The review said | Was it true? | Now |
|---|---|---|
| 3 test files and 24 tests, none for the agent loop, permissions or the daemon | Yes | 370 test files and 3,755 tests, with CI on Linux, macOS, Windows, arm64 and Termux. |
| Telegram errors swallowed with `.catch(() => {})` | Yes | The 40 in the chat channels now log what failed. A question that never reached you logs a warning. |
| When every provider fails, the user is told "loop detected" | Yes | The message says "All providers failed", that work is paused, and to send "continue". |

The tests were the review's most damning point, and they were worth the most to fix. Our benchmark of Undo last week turned up three bugs in our own code before any user did. That only happens when you measure instead of trusting the design document, which is the review's argument in one sentence.

## Permissions

| The review said | Was it true? | Now |
|---|---|---|
| The path check doesn't resolve symlinks, so `/safe/dir/../../etc/passwd` gets through | Yes | Paths are checked at their real location, and a symlink that leads outside an allowed folder is refused. |
| Environment variables aren't expanded, so `rm $SENSITIVE_PATH` isn't caught | Yes | Commands are read the way the shell reads them before the blocklist: quotes removed, `$HOME` expanded, `sudo`, `env` and `bash -c` unwrapped, and a program or target built from `$(…)` treated as unknown instead of vanishing. |
| Telegram's "Allow All" can't be turned off | Yes | Switching back to Ask Me turns it off. This week we also found that the whole-disk grant Allow All adds had never matched any path because of a `"/" + "/"` bug, and on Windows covered only one drive. Both are fixed, and switching it off now removes the grant. |
| A crash loses the conversation and pending approvals | Yes | Conversations are saved to disk and survive restarts, and bot runs cut short resume where they stopped. A question waiting for your approval still ends with the run that asked it. |

## What we changed about how we talk

"Perfected" is gone from the README and the site. The review ends with a rule I agree with: when you see the word "perfected", go and read the code. The fairest answer to the review is that people can now read the code and the measurements and check us. Every row above links to a decision record, and the numbers come from runs anyone can repeat.

The review also gave Mercury some credit: real design thinking, good decision records, the right direction for memory, the soul files and the permission tiers. Seven months later I'd like to think the code has caught up with more of that design. The review was right that it hadn't in May.

If you find something else we got wrong, open an issue. Show us the code path, the way this review did.

https://github.com/cosmicstack-labs/mercury-agent
