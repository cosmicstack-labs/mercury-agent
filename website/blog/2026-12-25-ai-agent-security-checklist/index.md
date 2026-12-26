---
slug: ai-agent-security-checklist
title: "Is Your AI Agent Safe? A 10-Point Security Checklist"
description: "A vendor-neutral AI agent security checklist: permissions, sandboxing, secrets, egress, injection, logs, undo, signing, remote access and plugins."
authors: [mercury-eng]
tags: [security, ai-agents, self-hosted-ai]
image: ./cover.jpg
keywords: [ai agent security checklist, is my ai agent safe, ai agent security, secure ai agent setup, ai agent sandboxing, ai agent permissions, prompt injection checklist, ai agent audit log, self-hosted ai agent security, agentic ai security best practices, ai agent code signing]
draft: false
---

This is the AI agent security checklist we use when we look at any agent that can run commands, edit files or send messages for you. It has ten points, and each one is a question you can answer in a few minutes from the agent's docs and settings. Under each point we say how Mercury handles it, checked against our code and docs. Mercury is our product and we're biased, so we've also marked where Mercury is weak, including two points where we'd fail our own checklist today.

{/* truncate */}

## Why an AI agent security checklist

An agent turns model output into actions. The [OWASP Top 10 for LLM applications](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/) calls the resulting risk "Excessive Agency" and names three root causes: excessive functionality, excessive permissions and excessive autonomy. Every point below shrinks one of those. None of them depends on the model behaving well, because a model that read the wrong web page won't.

## The checklist at a glance

| # | Check | What good looks like | Mercury today |
|---|---|---|---|
| 1 | Permissions | Asks before risky actions by default; a blocklist nothing overrides | Ask Me, Auto and Allow All modes; blocklist in every mode |
| 2 | Sandboxing | Commands run in an OS or container sandbox | **Weak.** No OS sandbox for shell commands |
| 3 | Secrets | The agent can't read its own keys or yours | File tools refuse Mercury's login tokens; remote devices can't open home-folder keys |
| 4 | Network egress | Outbound requests are limited or checked | SSRF guard; data-leak check after untrusted reads |
| 5 | Prompt injection | Actions after reading untrusted text need a human | Gated in code; relaxed for strong models in attended chats |
| 6 | Audit logs | A record of approvals and sensitive actions | `~/.mercury/security/audit.jsonl` |
| 7 | Undo | You can roll back what a task changed | Per-task Undo for files, folders and local commits |
| 8 | Updates and signing | Signed updates, signed binaries | Signed updates. **Weak:** Desktop app not code-signed |
| 9 | Remote access | New devices need approval; no passwords on the wire | Pairing code or device token; sensitive remote actions ask |
| 10 | Plugins | Declared permissions, verified installs | Declared hosts and secrets; checksum-verified catalog |

## 1. Permissions

**Check:** What's the default mode? Is there a list of commands it refuses even when you've said "allow everything"?

**Mercury:** Three modes, described in the [permissions reference](/docs/reference/permissions): Ask Me, which prompts before file writes and non-read-only commands; Auto, where a separate reviewer model decides instead of you; and Allow All. A blocklist applies in every mode. The [1.5.7 notes](/docs/releases/1.5.7) say commands are now read the way the shell will read them before matching, so `bash -c 'rm -rf /'` or `/usr/bin/sudo` can't dodge the list, and a command Mercury can't read before it runs (`curl … | sh`, `eval "$X"`) asks even under Allow All. One caveat from the same notes: "`python -c` and similar can still do anything under Allow All." We cover the layers in [Asks before it acts](/blog/asks-before-it-acts).

## 2. Sandboxing

**Check:** Do shell commands run inside an OS sandbox or container, or as your user with your full access?

**Mercury:** This is a weak point. Mercury runs commands as your user, on your machine, with no OS-level sandbox. We searched `src/` for Seatbelt, bubblewrap and Landlock and found none, and the permissions docs describe approval tiers and file scopes, not isolation. What limits a command is the permission layer above. If you need isolation, run Mercury itself in a VM, a container or a separate user account. Several other agents ship an optional sandbox, and we compare their documented defences in [how 8 AI agents defend against prompt injection](/blog/how-ai-agents-defend-against-prompt-injection).

## 3. Secrets

**Check:** Can the agent's file tools open the file that holds its API keys? Your `~/.ssh`? Does it print keys into the chat?

**Mercury:** `src/security/protected-paths.ts` keeps Mercury's own credential files out of reach: `.env`, `mercury.yaml`, device tokens, browser sessions, the attach token, and the GitHub and ChatGPT sign-in files. API callers can never read or write them. Remote devices are also refused your `~/.ssh`, `~/.gnupg`, `~/.aws`, `.netrc`, `.npmrc` and shell start-up files. Mercury's own file and shell tools refuse the token files outright, and writing `.env` or `mercury.yaml` always asks you (`src/capabilities/permissions.ts`). Reading was a gap, and writing this checklist is how we found it: in 1.5.7, Mercury's own file tools can still open `~/.mercury/.env`, which holds your API keys, because it counts as a config file you may ask Mercury to edit. Remote devices and API callers can't. We fixed it on main, and the fix ships in the next release: a file tool reads `.env` only after you say yes, every time and in every mode, shell commands that name it are blocked, and bots and scheduled runs can't read it at all. Auto mode's reviewer blocks "printing or sending passwords, keys, tokens" per the permissions docs. Plugins see only the secrets they declare (point 10).

## 4. Network egress

**Check:** Can the agent reach internal addresses (your router, cloud metadata)? Is anything checked before data leaves?

**Mercury:** `fetch_url` refuses private and internal targets, and 1.5.7 extended that to 6to4, NAT64 and bracketed IPv6 forms. After a turn reads anything untrusted, `src/security/exfil.ts` checks the request itself. A URL carrying something shaped like a key, an encoded blob or a long value asks first, and so do upload commands like `curl -d` or piping into `nc`. In our own test, a URL with a key-shaped query value asked, and a plain Wikipedia lookup did not. Mercury does not have a general outbound allowlist for shell commands, so a command you approve can reach anywhere your machine can.

## 5. Prompt injection

**Check:** After the agent reads a web page or file, can it still send messages, schedule tasks or push code without asking?

**Mercury:** ADR-044 makes this a code rule. Once a turn has read untrusted content, schedules, memory writes, skill installs, sending messages, pushes and pull requests need your explicit yes, even under Allow All. A pattern scanner flags hidden instructions in comments, invisible markup and zero-width text. We ran the tests (29 in `injection.test.ts`, 24 in `exfil.test.ts`, all passing) and showed what the scanner misses in the [prompt injection comparison](/blog/how-ai-agents-defend-against-prompt-injection). The weak spot: since [1.5.2](/docs/releases/1.5.2), with a recognised strong model in a chat you're in, Mercury warns but no longer asks, except before data leaves. Bots and scheduled runs keep the full gate.

## 6. Audit logs

**Check:** Is there a log of approvals, denials and sensitive actions that you can read after the fact?

**Mercury:** `src/security/audit.ts` writes `~/.mercury/security/audit.jsonl`, owner-only and kept to about 1 MB with one previous file. It records pairing, device revocation and expiry, remote sensitive actions and their answers, permission mode changes, Auto mode's allowed and blocked decisions, and failed sign-ins. `mercury doctor --security` summarises the setup. Ordinary tool calls in a chat are in the session history, not in this log.

## 7. Undo

**Check:** If the agent edits the wrong files or deletes a folder, is there a one-step rollback, and what does it not cover?

**Mercury:** Since [1.5.7](/docs/releases/1.5.7), every task keeps a journal under `~/.mercury/undo/` before it changes anything. `/undo` in any chat, or `mercury undo <task-id>` in a terminal, puts changed files back, removes what the task created and takes back its local commits that weren't pushed. A file you changed after the task is left alone. Copies are kept 14 days. Sent messages, pushes and scripts it couldn't read are listed as not undoable. The details are in [Undo for every task](/blog/undo-every-task), and we compare other agents' rollback in [which AI agents let you undo their mistakes](/blog/ai-agents-that-undo-mistakes).

## 8. Updates and signing

**Check:** Are updates signed and verified before they install? Are the app binaries code-signed by the publisher?

**Mercury:** Updates are signed. One update manifest is signed with minisign and verified by the runtime and the desktop app; an unverified or older manifest is ignored (ADR-036, [updating docs](/docs/desktop/updating)). A failed server update rolls back to the old version. The weak point is the Desktop app itself. The [Desktop docs](/docs/desktop/mercury-desktop) say it "isn't code-signed with an Apple or Windows certificate yet", and the [macOS page](/docs/desktop/macos) says it "isn't signed with an Apple Developer ID yet." So the first launch asks for confirmation, and Windows SmartScreen warns. The one-line macOS installer checks the download's SHA-256 and the app's code signature before installing, which helps, but a Developer ID would let macOS do that check for you.

## 9. Remote access

**Check:** Can someone on your network or tunnel reach the agent's dashboard? How do new devices get in?

**Mercury:** Mercury binds `127.0.0.1`, so remote access goes through a tunnel or Mercury Cloud. Since 1.5.7 there is no password: phones and other computers connect with a QR pairing code or a device token. Through a tunnel, sensitive actions such as plugin installs, turning on Allow All or changing channel tokens ask the owner with a 5-character code on a device they hold (ADR-035). Devices unused for 30 days are signed out, and the limit is 10. The [remote access docs](/docs/desktop/remote-access) list every setting.

## 10. Plugins

**Check:** Do plugins declare what they need? Are installs verified? Can you roll back?

**Mercury:** Per the [plugins reference](/docs/reference/plugins), a plugin lists the hosts its `ctx.fetch` may reach and the names from `~/.mercury/.env` it may read: "Nothing else is visible to it." Plugins can run in-process or as a separate process speaking MCP. Catalog installs are checksum-verified. Be clear about the limit: an in-process plugin is loaded with `import()` inside Mercury, so the declarations limit its helper APIs, not the JavaScript it can run. Install only plugins you trust, and prefer out-of-process ones.

## Where Mercury falls short

Two points we'd mark as failing: no OS sandbox for commands (2), and a Desktop app without Apple or Windows code signing (8). Two more are partial: prompt injection approvals are relaxed for strong models in attended chats (5), and in-process plugins run with Mercury's own privileges (10). We'd rather you know that before you install it.

## FAQ

**What is the biggest security risk with AI agents?**
OWASP names excessive agency: an agent with more functionality, permissions or autonomy than its task needs. Prompt injection is how that risk usually gets triggered.

**Should I run an AI agent in a sandbox or VM?**
If the agent runs shell commands and reads untrusted content, yes, unless it has its own sandbox. Mercury doesn't, so a VM or separate user account is the safer setup.

**Is Allow All mode safe?**
It removes most prompts. In Mercury the blocklist, the injection gate for small and unknown models, and the data-leak check still apply, but anything else you'd normally approve just runs.

**How do I know if my agent's updates are signed?**
Look for a signed manifest or signature check in its update docs. Mercury's is described in [Updating Mercury](/docs/desktop/updating).

## Sources

Checked on 25 December 2026.

- [OWASP LLM06:2025 Excessive Agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
- [OWASP LLM01: Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- Mercury docs: [Permissions](/docs/reference/permissions), [Plugins](/docs/reference/plugins), [Remote access](/docs/desktop/remote-access), [Mercury Desktop](/docs/desktop/mercury-desktop), [macOS](/docs/desktop/macos), [Updating](/docs/desktop/updating), [1.5.7 release notes](/docs/releases/1.5.7), [1.5.2 release notes](/docs/releases/1.5.2)
- Mercury decisions: [ADR-035, ADR-036, ADR-044, ADR-054 in DECISIONS.md](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)
- Mercury code: `src/security/protected-paths.ts`, `src/security/audit.ts`, `src/security/exfil.ts`, `src/security/tool-guard.ts`, `src/capabilities/permissions.ts`, `src/undo/journal.ts`
