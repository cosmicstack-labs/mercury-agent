---
slug: best-ai-agents-for-windows
title: "Best AI Agents for Windows in 2027"
description: "Which AI agents run natively on Windows, which need WSL, and which sandbox commands there. Seven agents checked against their official install docs."
authors: [mercury-eng]
tags: [engineering, ai-agents, ai-agent-comparison, self-hosted-ai]
image: ./cover.jpg
keywords: [best ai agents for windows, ai agent for windows, ai agents windows 11, claude code windows, codex windows, openclaw windows, hermes agent windows, grok build windows, ai coding agent windows native, ai agent without wsl, mercury agent windows]
draft: false
---

Finding the best AI agent for Windows used to start with one question: does it need WSL? In December 2026, every agent we checked has a native Windows install path. The differences that matter now are smaller and more practical: which shell the agent runs commands in, whether it can sandbox those commands on Windows, which Windows versions and CPUs it supports, and whether it opens windows on your desktop while it works.

We build Mercury, one of the agents below, so read this as a comparison from a biased author. Every claim about another product comes from its official install docs or pricing page, checked on 25 December 2026 and listed under Sources. We did not install or test any competitor for this post. Where we could not confirm something, the table says "not checked".

{/* truncate */}

## Seven AI agents for Windows at a glance

| Agent | Native Windows install | WSL | Command sandbox on native Windows | Windows versions and CPUs | Cheapest way in |
|---|---|---|---|---|---|
| Mercury | PowerShell installer, npm, Mercury Desktop (`.exe` or `.msi`) | Optional | None at the OS level; approval modes, blocklist, folder scopes | Windows 10 1809+ and 11, x64 only | Free, MIT licence |
| Claude Code | PowerShell or CMD installer, WinGet, npm, desktop app | Optional | Not supported; use WSL 2 | Windows 10 1809+ or Server 2019+, x64 or ARM64 | Claude Pro, $20 a month |
| Codex (OpenAI) | PowerShell installer, ChatGPT desktop app, IDE extension | Optional | Yes, native Windows sandbox | Windows 11 recommended; Windows 10 1809+ "best effort" | Limited access on ChatGPT Free; full CLI on Plus, $20 a month |
| Grok Build (formerly Cursor) | Desktop app (x64 and ARM64); CLI via PowerShell | Optional ("use PowerShell or WSL") | Not checked | Not checked | Free tier with limited agent requests |
| Antigravity CLI (Google) | PowerShell or CMD installer | Not checked | Not checked | Not checked | Not checked |
| OpenClaw | Windows Hub app, PowerShell installer | Optional, "most Linux-compatible" | Not checked for Windows | Windows Hub: Windows 10 20H2+ and 11; no native Gateway on Windows Server | Not checked |
| Hermes Agent | PowerShell installer; desktop app from the Microsoft Store | Optional | Not checked | Desktop app: Windows 11 22H2+, x64 or ARM64 | Not checked |

## Mercury on Windows, including what was broken until last week

Mercury installs natively with one PowerShell line, as the [Windows guide](/docs/getting-started/platforms/windows) shows:

```powershell
irm https://mercuryagent.sh/install.ps1 | iex
```

That downloads `mercury-win-x64.exe`, checks its SHA-256, puts it in `%USERPROFILE%\.mercury\bin` and adds that folder to your user `PATH` without admin rights. The npm package also works with Node.js 22 or newer, and [Mercury Desktop](/docs/desktop/mercury-desktop) ships a `Mercury_<version>_x64-setup.exe` or an `.msi` for managed installs. There is no native Windows arm64 build. On Windows on ARM, the docs point you to WSL or the npm route. The `.exe` and the desktop app are not code-signed yet, so SmartScreen shows "Windows protected your PC" on first run.

Now the honest part. Until [Mercury 1.5.7](/docs/releases/1.5.7), shipped on 24 December 2026, Mercury on Windows was rough in ways you could see:

- **A console window stayed open the whole time Mercury ran.** The login task started Mercury in a visible console with its log scrolling in it.
- **Every command opened its own terminal window.** Mercury runs in the background without a console, so each command, git call or check it started popped up a window of its own.
- **The model wrote bash for cmd.exe.** It was told only "win32", wrote bash commands that failed in cmd.exe, and retried them.
- **Read-only commands asked for approval every time.** On macOS, `ls`, `cat` and `grep` run without asking. On Windows they did not.

1.5.7 fixes all four. The login task now runs Windows PowerShell with `-WindowStyle Hidden`, the log goes to `daemon.log` (read it with `mercury logs`), and Task Scheduler still restarts Mercury after a crash. An existing install rewrites its login task the first time 1.5.7 starts. Child processes run hidden, as they already did on macOS and Linux.

Commands still run in cmd.exe. We tried running them in Git Bash and took it back before release: bash does not use `PATHEXT`, so `.cmd` programs stopped being found. Instead, the model is now told where it is. This is the exact line from the source:

```ts title="src/capabilities/shell/windows-shell.ts"
return 'On this Windows machine commands run in cmd.exe, not bash: use double quotes only, Windows commands (dir, type, findstr, where) or `powershell -NoProfile -Command "..."` for scripting. A simple ls, cat, grep, head or find with no pipes runs directly when Git for Windows is installed.';
```

That last sentence is the read-only fix. When Git for Windows is installed, simple commands such as `ls`, `cat`, `grep`, `head` and `find` with no pipes resolve from `Program Files\Git\usr\bin` first and run directly, without a shell, so they no longer ask for approval (`src/capabilities/shell/argv-lane.ts`). Anything with a pipe or redirection still goes through the normal [permission rules](/docs/reference/permissions).

How we checked it: Mercury's CI runs its whole test suite on a GitHub Actions `windows-latest` runner. One test, `src/cli/service-windows-hidden.test.ts`, runs only on Windows and executes the exact command line Task Scheduler uses, against a stand-in for Mercury in a folder whose name has a space and an apostrophe. It checks that the arguments arrive intact, that the log path is passed through, and that the exit code comes back so restart-on-failure works. That is the only Windows testing we can cite here. A CI runner checks the command, not what you see on your desktop at sign-in, so if you still get a window after upgrading, please [open an issue](https://github.com/cosmicstack-labs/mercury-agent/issues).

Mercury has no OS-level sandbox for shell commands on any platform. Control comes from approval modes (Auto, Ask Me, Allow All), a blocklist and per-folder scopes. We wrote about the trade-offs in [least-privilege agent permissions](/blog/agent-permissions-least-privilege).

## Claude Code

Anthropic's [setup page](https://code.claude.com/docs/en/setup) lists Windows 10 1809+ and Windows Server 2019+ on x64 or ARM64. You install from PowerShell (`irm https://claude.ai/install.ps1 | iex`), from CMD, or with `winget install Anthropic.ClaudeCode`, and you do not need to run as Administrator. A desktop app is offered for Windows x64 and ARM64.

The shell detail matters on Windows. With Git for Windows installed, Claude Code uses Git Bash for its Bash tool. Without it, Claude Code runs shell commands through its PowerShell tool. Bash sandboxing is "not supported" on native Windows: Anthropic's [sandboxing page](https://code.claude.com/docs/en/sandboxing) says it runs on macOS, Linux and WSL2, and tells Windows users to run Claude Code in WSL2 to use it. The same page warns that the sandbox "isn't a security boundary".

Claude Code needs a paid Claude plan or an Anthropic Console account. The free plan does not include it. [Claude Pro](https://claude.com/pricing) is $20 a month, or $17 a month billed annually. The licence file in Anthropic's repository reads "All rights reserved", so it is not open source.

## Codex

OpenAI's [Windows page](https://learn.chatgpt.com/docs/windows/windows-sandbox) says Codex runs natively in PowerShell through the ChatGPT desktop app, the CLI or the IDE extension, "with a Windows sandbox instead of requiring WSL or a virtual machine". Of the agents here, it is the only one where we found docs describing a native Windows command sandbox in detail. There are three implementations. The recommended one, `mxc`, needs Windows 11 24H2 (build 26100.9278) or 25H2 (build 26200.9278) or later and no admin setup. The `elevated` fallback needs administrator-approved setup, and the `unelevated` fallback has weaker network isolation.

Windows 11 is "Recommended", and a fully updated Windows 10 is "Best effort". The CLI installs with `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"` and is Apache-2.0 licensed on [GitHub](https://github.com/openai/codex). OpenAI's [pricing page](https://learn.chatgpt.com/docs/pricing) gives Free and Go limited Codex access in the desktop app, and Plus at $20 a month adds the CLI, the IDE extension and the web.

## Grok Build, formerly Cursor

Cursor's own homepage now carries the banner "Cursor is now Grok Build", and its blog says "Cursor has officially been acquired by SpaceX" (14 August 2026). The [download page](https://cursor.com/download) still offers Windows x64 and ARM64, each with System and User installers. The CLI docs now live at [docs.grok.com](https://docs.grok.com/build/overview), with a PowerShell installer (`irm https://x.ai/cli/unified/install.ps1 | iex`) and the note "On Windows, use PowerShell or WSL". The terminal docs describe a sandbox that "blocks unauthorized file access and network activity", but defer platform support to a page we did not check, so the table says "not checked". [Grok pricing](https://grok.com/pricing) lists a Free plan with limited Grok Build agent requests and Plus at $8 a month.

## Antigravity CLI and Gemini CLI

Google's Gemini CLI [installation page](https://geminicli.com/docs/get-started/installation/) lists Windows 11 24H2+ and Node.js 20+. It also says that for unpaid and Google One users, Gemini CLI "was replaced by Antigravity CLI on June 18th, 2026". The [Antigravity CLI docs](https://antigravity.google/docs/cli) give a PowerShell installer (`irm https://antigravity.google/cli/install.ps1 | iex`) and a CMD installer. We did not check its Windows sandbox or its free limits.

## OpenClaw

OpenClaw's [Windows page](https://docs.openclaw.ai/platforms/windows) recommends Windows Hub, a native companion app for Windows 10 20H2+ and Windows 11 that installs without admin rights, or a PowerShell installer (`iwr -useb https://openclaw.ai/install.ps1 | iex`). WSL2 is offered "for the most Linux-compatible Gateway". The page lists real limits: Windows Server does not support the native Gateway, a new workspace needs Git for Windows on `PATH`, and starting at boot needs elevation.

## Hermes Agent

Hermes Agent's [installation page](https://hermesagent.com/docs/getting-started/installation) documents a native PowerShell install, `iex (irm https://hermesagent.com/install.ps1)`, and a desktop app for Windows 11 22H2 or later on x64 or ARM64, from the Microsoft Store. Older Windows versions are pointed to the source installer or WSL2. If Git is missing, the script can install a pinned Git for Windows. We have [compared Hermes and Mercury on a small Linux server](/blog/hermes-agent-took-155-seconds-to-boot) before. That test did not involve Windows.

## Which one fits on a Windows PC

- **You want sandboxed commands without WSL.** Codex is the only agent here where we found a documented native Windows sandbox, and its best mode needs a recent Windows 11 build.
- **You want sandboxing with Claude Code.** Run it inside WSL 2. Native Windows has no sandbox.
- **You are on Windows on ARM.** Claude Code, Grok Build and the Hermes desktop app list ARM64. Mercury does not ship a native arm64 build.
- **You want a free, self-hosted agent that runs in the background.** Mercury or OpenClaw. If you pick Mercury, use 1.5.7 or later, because earlier versions opened console windows.

For a wider comparison that covers memory, scheduling and permissions, see [nine AI agents compared for real work](/blog/six-ai-agents-compared-for-real-work).

## FAQ

### Do I need WSL to run an AI agent on Windows?

No, for every agent in this list. Each one has a native install path. WSL still helps in two cases: Claude Code's Bash sandbox only works there, and OpenClaw describes its WSL2 Gateway as the most Linux-compatible option.

### Which AI coding agent can sandbox commands on native Windows?

Codex, according to OpenAI's docs. Its recommended `mxc` sandbox needs Windows 11 24H2 or 25H2 at the builds listed above. Claude Code says sandboxing is not supported on native Windows. We did not check Grok Build, Antigravity CLI, OpenClaw or Hermes Agent for this.

### Why does an AI agent open a terminal window for every command on Windows?

In Mercury's case, the cause was that it runs in the background without a console, and each command, git call or check it started opened a terminal window of its own. Since 1.5.7 those processes start hidden, as they do on macOS and Linux. We did not check how other agents handle this.

### Does Mercury run on Windows on ARM?

There is no native arm64 binary. The Windows guide suggests WSL or the npm package with a compatible Node.js 22+ build.

### Is Mercury free on Windows?

Yes. Mercury is MIT licensed. You pay only for the model provider you choose, or nothing if you run local models with Ollama.

## Sources

All checked on 25 December 2026.

**Mercury**
- [Mercury 1.5.7 release notes](/docs/releases/1.5.7) and `CHANGELOG.md`
- [Windows install guide](/docs/getting-started/platforms/windows)
- [Mercury Desktop: install and first run](/docs/desktop/mercury-desktop)
- [Permissions reference](/docs/reference/permissions)
- Source: `src/cli/service.ts`, `src/capabilities/shell/windows-shell.ts`, `src/capabilities/shell/argv-lane.ts`, `src/cli/service-windows-hidden.test.ts`, `.github/workflows/ci.yml`

**Claude Code**
- [Advanced setup](https://code.claude.com/docs/en/setup) (Anthropic)
- [Bash sandboxing overview](https://code.claude.com/docs/en/sandboxing) (Anthropic)
- [Claude pricing](https://claude.com/pricing) (Anthropic)
- [Claude Code licence file](https://github.com/anthropics/claude-code/blob/main/LICENSE.md) (Anthropic)

**Codex**
- [Codex on Windows](https://learn.chatgpt.com/docs/windows/windows-sandbox) (OpenAI)
- [Codex repository](https://github.com/openai/codex) (OpenAI)
- [Codex pricing](https://learn.chatgpt.com/docs/pricing) (OpenAI)

**Grok Build (formerly Cursor)**
- [Cursor homepage](https://cursor.com/) and [Cursor blog](https://cursor.com/blog)
- [Cursor download page](https://cursor.com/download)
- [Grok Build TUI overview](https://docs.grok.com/build/overview) (xAI)
- [Grok Build terminal tool](https://docs.grok.com/build/agents-window/agent/tools/terminal) (xAI)
- [Grok pricing](https://grok.com/pricing)

**Google**
- [Gemini CLI installation](https://geminicli.com/docs/get-started/installation/)
- [Gemini CLI repository](https://github.com/google-gemini/gemini-cli)
- [Antigravity CLI](https://antigravity.google/docs/cli)

**OpenClaw**
- [OpenClaw on Windows](https://docs.openclaw.ai/platforms/windows)

**Hermes Agent**
- [Hermes Agent installation](https://hermesagent.com/docs/getting-started/installation)
