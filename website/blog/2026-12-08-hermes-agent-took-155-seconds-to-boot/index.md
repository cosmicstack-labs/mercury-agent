---
slug: hermes-agent-took-155-seconds-to-boot
title: "8 agents on a 4 GiB server: Mercury vs Hermes Agent"
description: "Eight Mercury and eight Hermes Agent instances, started at once on 2 CPUs and 4 GiB, same model and task, every answer verified: completion time, memory, tokens."
authors: [mercuryagent]
tags: [engineering, ai-agent-comparison, ai-agents]
image: ./cover.jpg
keywords: [mercury agent vs hermes agent, ai agent benchmark, multi-agent fleet, agent memory footprint, agent startup time, self-hosted ai agents, hermes agent]
draft: false
---

We started eight instances of Mercury and eight of Hermes Agent at the same moment, on a server limited to 2 CPUs and 4 GiB of RAM, against the same model and the same task, with every answer checked by an independent validator. Both agents answered all 16 tasks correctly. Mercury's fleet finished in **78 s** with a peak of **1.19 GiB**. Hermes Agent's fleet finished in **171 s** with a peak of **3.77 GiB**, 94% of the limit, and each Hermes instance spent a median of **about 155 s** before it sent its first model request.

The result is narrow, and we want it read that way: the agents are close one at a time, and the gap opens under contention. This post sets out the method, the numbers, the cases where Hermes is better, and the limits of what two rounds can show.

{/* truncate */}

https://youtu.be/CCw7qWHzvIA

## Results

| 8 agents at once, 2 CPU / 4 GiB, no swap | Mercury 1.5.5 | Hermes Agent |
|---|---|---|
| Correct answers (2 rounds) | **16/16** | **16/16** |
| Fleet completion, round 1 / round 2 | **77.8 s / 83.3 s** | 170.6 s / 179.8 s |
| Median completion per instance | **72.0 s / 73.0 s** | 167.5 s / 172.9 s |
| Median start-up (launch to first model request) | **59.0 s / 59.7 s** | 154.2 s / 156.1 s |
| Median working time (first request to last response) | **12.7 s / 13.6 s** | 13.6 s / 16.7 s |
| Peak memory, whole fleet | **1,218 MiB / 1,224 MiB** | 3,864 MiB / 3,870 MiB |
| Out-of-memory kills | 0 | 0 |
| Model calls, whole fleet | 53 / 53 | **30 / 36** |
| Input tokens, whole fleet | 588K / 591K | **338K / 415K** |
| Output tokens, whole fleet | 14.2K / 14.8K | **7.7K / 11.3K** |

Averaged over both rounds, Mercury completed the fleet **2.2× faster** (80.6 s against 175.2 s) and peaked at **3.2× less memory** (1,221 MiB against 3,867 MiB). Hermes Agent used **1.6× fewer tokens** (772K against 1,208K, input and output together).

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta
  title "Fleet completion, 8 agents (s, mean of 2 rounds)"
  x-axis ["Mercury", "Hermes Agent"]
  y-axis "seconds" 0 --> 200
  bar [80.6, 175.2]
```

## The question

A single-agent benchmark mostly measures the model. With the model held constant, two agents finishing a small coding task differ by seconds, because model latency dominates the wall clock. Our own baseline below confirms it: one Mercury and one Hermes, alone on the same box, finish within 1.5 s of each other.

What an agent controls is everything around the model: the size of its process, the cost of starting it, and how it behaves when it shares a machine. That only becomes visible with several instances at once, which is the normal case for us. Mercury Bots runs a fleet of agents side by side, and Mercury Cloud packs many of them onto small hosts. So the question is specific: **what does it cost to run N agents concurrently on a fixed, small machine, and how does that cost grow with N?**

## Method

### Environment

Each fleet runs in a fresh Docker container started with `--cpus 2 --memory 4g --memory-swap 4g`. Equal memory and memory-swap limits mean no swap: the 4 GiB is the whole budget, and going over it gets processes killed by the kernel. We counted every kill.

### Workload

Every instance receives the same prompt:

```text
In the current folder, create primes.py with a function primes(n) that returns
all primes below n using a sieve, and test_primes.py with at least 3 unittest
test cases. Run the tests, then run primes.py for n = 2,000,000 and tell me how
many primes there are and their sum.
```

The task is deliberately small. It still exercises the full tool loop: write two files, run shell commands, read their output, and report. Keeping the model's share of the time short is what lets start-up and per-process overhead show.

### Model path and metering

All 16 instances call the same upstream model, `deepseek-flash` at `api.deepseek.com`, through a metering proxy we wrote for the test. The proxy forwards each request unchanged and logs a timestamp, the token counts and the caller's lane. Each instance has its own lane, so calls can be attributed. **Every token figure in this post comes from the proxy**, never from either agent's own reporting.

### Correctness

A validator runs after each instance and trusts nothing the agent says about itself. It computes the answer independently (148,933 primes below 2,000,000, summing to 142,913,828,922), checks that both files exist, reruns the agent's tests from scratch, requires at least 3 passing tests, and checks that the final reply states both numbers. All 32 fleet instances passed.

### The agents

| | Mercury | Hermes Agent |
|---|---|---|
| Version | 1.5.5 release, the single 111 MiB Linux executable | Built from source at [`2e0157dd93`](https://github.com/NousResearch/hermes-agent/commit/2e0157dd930767521e3f9ed1a7f61a7b59a0576d) (8 December 2026) |
| Image | Mounted read-only into `mcr.microsoft.com/playwright:v1.49.0-noble` | Its own image, built from that commit |
| Invocation | `mercury start --foreground`, with a driver typing the prompt into the terminal UI | `hermes -z "<prompt>" --yolo`, one-shot |
| Tool approvals | Off: the driver picks **Allow All** at Mercury's start-up prompt, and all 16 runs show Allow All in the status bar | Off: `--yolo` approves every tool call |
| Per-instance state | Own home directory and empty working folder | Own `HERMES_HOME`, gateway lock directory and empty working folder |
| Shared state | The executable, mounted once | Code, tools, cache, installs and skills symlinked from one copy, not duplicated 8 times |

Neither agent ever waited for an approval. Mercury's config turned off everything the task doesn't use: chat channels, Second Brain, sub-agents, bots, tool discovery and the web server. Sharing Hermes's heavy folders through symlinks was a deliberate concession to Hermes, so the comparison measures each agent's processes and not eight copies of its install.

### Timing

For instance *i*, launched at *t₀* with its first model request at *tᶠᵢ* and its last model response at *tˡᵢ*:

- **start-up** = *tᶠᵢ* − *t₀*
- **working time** = *tˡᵢ* − *tᶠᵢ*
- **instance completion** = *tˡᵢ* − *t₀*
- **fleet completion** = maxᵢ(*tˡᵢ*) − *t₀*

All timestamps come from the proxy. Start-up counts for both agents, because in a fleet the time to start is time you wait. Hermes exits after answering. Mercury stays open, so the harness treats 15 s without a request as "finished", and those 15 s are not counted.

### Memory

A sampler inside the container reads the cgroup's `memory.current` every 250 ms, and peak memory is the highest reading for the fleet. It includes the container's page cache, because that is what the kernel charges against the limit.

All memory figures are in binary units: 1 GiB is 1,024 MiB, and Docker's `4g` limit is 4 GiB, or 4,096 MiB.

### Controls

Two rounds, each in a fresh container, with the order of the two agents shuffled in each round.

## Analysis

### The gap is start-up, and it grows with N

Splitting each instance's time into start-up and working time locates the difference. Working time is close: medians of 12.7 s and 13.6 s for Mercury, and 13.6 s and 16.7 s for Hermes. Mercury makes more model calls per task (6.6 per instance against 4.1), and still completes its working phase at least as fast.

Start-up is different. The same box at two fleet sizes:

| Concurrent agents | Mercury, median start-up | Hermes Agent, median start-up |
|---|---|---|
| 2 | ~51 s | **~40 s** |
| 8 | **~59 s** | ~155 s |
| Change from 2 to 8 | +8 s | +115 s |

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#2b84e6"
---
xychart-beta
  title "Median start-up by fleet size (s)"
  x-axis ["Mercury, 2", "Mercury, 8", "Hermes, 2", "Hermes, 8"]
  y-axis "seconds" 0 --> 170
  bar [51, 59, 40, 155]
```

At 2 agents Hermes starts faster. From 2 to 8, Mercury's start-up grows by about 16% and Hermes's by almost 4×.

### A memory model for the fleet

Alone on the box, one Hermes process peaked at about **514 MiB** resident and one Mercury process at about **216 MiB**. Those single-agent figures are per-process resident memory, while the fleet figures are the cgroup's total, page cache included. They are measured differently, so the comparisons below are a rough guide, not an accounting. Two observations follow.

**Hermes's fleet is close to the sum of its processes.** 8 × 514 MiB is about 4,100 MiB, only just over the 4,096 MiB limit. The fleet peaked at 3,864 MiB with no out-of-memory kills, which means the kernel held it just under the limit, reclaiming page cache while eight processes competed for two CPUs to load.

**Mercury's fleet is well below the sum of its processes.** 8 × 216 MiB is about 1,730 MiB, yet the fleet peaked at 1,218 MiB. The likely reason is sharing: resident size counts the pages of a memory-mapped executable in every process, but the cgroup charges a shared, read-only file page once. One 111 MiB executable mapped by eight processes costs roughly one copy. Hermes's state is mostly built at start-up inside each process (imports and their heap), and that memory can't be shared between processes the same way.

The second observation also explains the first. A process whose footprint is mostly shared and read-only adds little per extra instance. A process whose footprint is mostly private adds its full size, so a fleet of them reaches the limit, and once there each new start-up competes with reclaim.

To be exact about evidence: we **measured** the start-up times, the cgroup memory curve, the per-process peaks and the absence of OOM kills. The page-sharing account and "Hermes slows down because the cgroup is under memory pressure while 8 processes share 2 CPUs" are **inferences** consistent with those measurements. We did not profile inside the Hermes processes, and we did not measure Mercury's shared and private pages separately.

### Single-agent baseline

Before the fleet runs we ran one of each, three rounds, same box, model, task and validator. This clock runs from the first model request to the last response, so start-up is excluded.

| One agent at a time, 3 rounds | Mercury 1.5.5 | Hermes Agent |
|---|---|---|
| Correct answers | 3/3 | 3/3 |
| Median task time | 9.58 s | **8.07 s** |
| Median model calls | 5 | **4** |
| Median input tokens | 54,498 | **44,762** |
| Median output tokens | 1,206 | **971** |
| Median output speed | **349 tok/s** | 335 tok/s |
| Median peak memory | **217 MiB** | 514 MiB |

One on one, Hermes is 1.5 s faster and uses fewer tokens, and Mercury uses less than half the memory. The memory difference doesn't matter for one agent and decides the outcome for eight.

## Where Hermes Agent is better

- **Tokens.** Hermes used 1.6× fewer tokens in the fleet and fewer in every single-agent round, because it completes the task in fewer model calls. If you run one agent at a time and pay per token, that is the number that matters.
- **Small fleets.** With 2 concurrent agents Hermes finished first: 50.3 s for the whole fleet against Mercury's 62.7 s. Mercury's advantage appears as the fleet grows.
- **Single runs.** Alone on the box, Hermes completed the task 1.5 s faster.

The claim we make is therefore bounded: **with many agents on a small machine, Mercury completes sooner and needs a fraction of the memory.** It is not a claim about single-agent speed or cost.

## Limits of this test

- **Sample size.** Two fleet rounds and three single-agent rounds. The two fleet rounds agree closely (fleet completion within about 7%, peak memory within 0.5%, for each agent), but they don't establish variance.
- **One task, one model, one machine shape.** A long task shifts weight from start-up to working time, where the agents are close. A different model changes call counts and tokens. More CPUs or memory delay the contention point for both agents.
- **Asymmetric invocation.** Hermes ran one-shot from its command line; Mercury ran its full terminal UI with a driver typing the prompt. The typing adds about 3 to 4 s to Mercury's start-up, so it works against Mercury, not for it.
- **Completion detection.** Mercury's finish is inferred from 15 s without a model request, which is not counted. A late request inside that window would have extended the measurement, not hidden it.
- **Memory accounting.** Peak memory includes page cache, as the kernel's limit does. It is not the same quantity as summed resident memory, which is why the two are reported separately above.

## What this shows about Mercury

Mercury's start-up in this harness is about 51 s even with only 2 agents in the box. It barely grows with fleet size, which is what this test is about, but 51 s is too slow in absolute terms and we have not yet profiled where it goes. Mercury also makes more model calls than a task this size needs, and that is where its extra tokens come from. Both are on our list, and we'll rerun this exact test once they're fixed.

## Reproducing it

Everything that determines the result is specified above: the container limits, each agent's image and invocation, the prompt, the validator's rules, the timing definitions and the memory sampler. The harness is a small set of Python scripts: the metering proxy, a fleet launcher that samples the cgroup and its OOM counter, and the validator. If you run it with other hardware, another model or a larger fleet and get different numbers, we want to see them.

Mercury is at [mercuryagent.sh](https://mercuryagent.sh), and the source is on GitHub:

https://github.com/cosmicstack-labs/mercury-agent
