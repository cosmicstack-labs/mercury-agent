---
slug: vote-for-mercury-in-the-harness-arena
title: "Vote for Mercury in the Hugging Face Harness Arena"
description: "Mercury is on the ballot in the Harness Arena on Hugging Face. How the vote works, who can vote, and how to vote for Mercury in under a minute."
authors: [mercury-eng]
tags: [news, ai-agents]
image: ./cover.jpg
keywords: [harness arena, hugging face harness leaderboard, vote for mercury agent, favourite coding agent harness, ai agent harness vote, mercury agent hugging face, harness leaderboard arena, community favourite harness]
draft: false
---

Mercury Agent is on the ballot in the Harness Arena, the community vote that sits next to the [Harness Leaderboard](https://huggingface.co/spaces/harness-hub/harness-leaderboard) on Hugging Face. If you use Mercury and like it, we'd be grateful for your vote. It takes under a minute: open the [arena](https://harness-hub-harness-leaderboard.hf.space/arena), search for "Mercury", sign in with Hugging Face and vote.

{/* truncate */}

This is a temporary post for a temporary campaign. We'll take the banner off the site and the README when the push is over.

## What the arena is

The Harness Leaderboard asks a practical question: which coding-agent harness should you run a given open model in? It runs the same model, with the same weights and the same reasoning effort, through dozens of harnesses on Terminal-Bench 2.1 and DeepSWE, three attempts per task, and publishes every trial. Its README calls it Joel Niklaus's leaderboard, and it runs on Hugging Face infrastructure.

The arena is the other half. Its page asks "Which coding-agent harness do you enjoy using most?" and says plainly that it shows "what the community likes, not what scores best." 77 harnesses are on the ballot as we write this, including Mercury Agent, listed by Cosmic Stack with this description:

> A personal assistant daemon (terminal, desktop, phone and chat apps) with a 'Mercury Code' coding mode, a 75-step AI SDK loop that refuses to end on narration, and Ask Me / Auto / Allow All permission modes.

Mercury hasn't been run on the scored board yet, so the arena is where Mercury users can be counted today.

## How the vote works

We read the arena's source (`hlb/arena.py` in the Space) so we could tell you exactly how a vote counts:

- **Who can vote.** Anyone signed in with a Hugging Face account that is at least 30 days old.
- **How often.** One vote per account per UTC day. A new vote on the same day replaces your earlier one, and the vote you hold at midnight UTC is the one that counts.
- **How the ranking works.** Votes only. Each harness's place is its share of the votes cast in the last 30 days, with all-time counts shown beside it.
- **Privacy.** The arena stores a keyed hash of your username, never the name itself.

Because the ranking covers a rolling 30 days, a vote today counts for the next month, and voting again tomorrow counts again.

## How to vote for Mercury

1. Open the [Harness Arena](https://harness-hub-harness-leaderboard.hf.space/arena).
2. Type "Mercury" in the search box ("Find a harness…").
3. Sign in with your Hugging Face account. If the page opens inside another page, it asks you to continue in a new tab, because browsers keep embedded pages signed out.
4. Vote for Mercury Agent.

Come back tomorrow if you'd like to vote again. Please vote only with your own account: the point of a community vote is that it counts real people.

## Why we're asking

The arena opened in mid-December, and people choosing a harness look at it. Mercury is young, built by a small team, and most of the people who'd vote for it don't know the arena exists. As we write this on 29 December, Mercury has a handful of votes. Every vote moves it up the list, where more developers will find it.

If you haven't tried Mercury yet, start with the [install guide](/docs) or [Mercury Desktop](/download), and see what it does in [Everything you can do with Mercury](/blog/mercury-agent-features). Then vote if you like it.

## Sources

- [Harness Leaderboard Space and README](https://huggingface.co/spaces/harness-hub/harness-leaderboard), checked 29 December 2026
- [The Harness Arena](https://harness-hub-harness-leaderboard.hf.space/arena)
- The arena's voting rules: `hlb/arena.py` and its catalog `hlb/data/arena.json` in the Space repository
