---
slug: how-to-connect-mcp-servers-to-mercury-agent
title: "How to Connect MCP Servers to Mercury Agent"
description: "Connect local or remote MCP servers to Mercury Agent, choose which tools it can use, protect secrets, and control which actions require approval."
authors: [tashiriskhan]
tags: [product, security, self-hosted-ai, ai-agents]
image: ./cover.jpg
keywords: [mercury agent mcp, connect mcp server, model context protocol agent, mcp tools ai agent, add mcp server mercury, mercury mcp server]
date: 2026-12-23
draft: false
---

MCP, or Model Context Protocol, lets Mercury Agent connect to external tools and data sources without those integrations being built directly into Mercury. An MCP server might expose files, a database, internal company tools, or a browser. For everything else Mercury can do, see our [Mercury Agent features guide](/blog/mercury-agent-features).

Mercury keeps those capabilities opt-in: a server's tools are hidden until you explicitly allow them, and MCP calls have their own approval rules.

{/* truncate */}

This guide covers setup. For the rules that decide when Mercury asks before it acts, read [Mercury Asks Before It Acts](/blog/asks-before-it-acts).

## What you need

- Mercury Agent installed and working.
- An MCP server. It runs in one of two ways:
  - **Local (stdio):** Mercury starts a command on your computer and talks to it directly.
  - **Remote (HTTP):** Mercury connects to a Streamable HTTP address that someone else runs.

## Step 1: Add the server

For a local server, give Mercury the command that starts it:

```bash
mercury mcp add notes --stdio npx -- -y @modelcontextprotocol/server-filesystem ~/notes
```

For a remote server, give it the address:

```bash
mercury mcp add docs --http https://mcp.example.com/mcp
```

Mercury shows the exact command it will start, and asks before it saves a local server. Then it tests the connection. If the test fails, Mercury asks whether to save the server anyway. You can answer no and check the command.

To save a server without starting it, add `--disabled`. Turn it on later with `mercury mcp enable <id>`.

## Step 2: Choose which tools the agent can see

A server can offer many tools. Mercury hides them all until you allow some. Check what the server offers. In a chat, run:

```text
/mcp tools notes
```

It lists each tool as allowed, hidden, or skipped. Then allow the ones you want:

```bash
mercury mcp allow notes list_directory search_files
```

Use `'*'` to allow every tool, or `mercury mcp disallow <id> <tools...>` to hide one again. Start with a short list. You can always add more.

### MCP servers can also expose resources

Some MCP servers expose reference material, such as documents or database schemas, in addition to tools. Mercury supports opt-in text resources, controlled separately with `resources.allow`, `resources.deny` and `resources.autoApprove`.

Allowing a server's tools does not automatically allow its resources. See the [MCP docs](https://mercuryagent.sh/docs/integrations/mcp) for the resource settings.

## Step 3: Decide what runs without asking

Every MCP tool call asks you first by default. Mercury shows the server, the tool and the arguments, and you answer yes, always, or no. "Always" lets that tool run for the rest of that chat while Mercury keeps running. It is not saved to `mercury.yaml`.

If you trust a tool completely, list it under auto-approve when you add the server with `--auto-approve`, or edit `mercury.yaml`. Only tools explicitly listed in `autoApprove` run without a prompt. It accepts exact tool names, not wildcards, so newly added tools cannot silently become auto-approved. Keep the list short. A tool that can change files or send messages is a poor choice for auto-approve.

Two rules apply to every MCP call:

- **Allow All does not mean "allow every MCP tool."** Allow All mode does not skip the MCP prompt. Only tools named in `autoApprove` run without asking.
- A shell command that changes the MCP setup (`mercury mcp add`, `enable`, `allow` and similar) or names `mercury.yaml` also asks, even under Allow All.

## Step 4: Keep secrets out of the config

Some servers need a key. Do not paste the key into the command or the config. Put the token in `~/.mercury/.env` and refer to it by name:

```bash
# ~/.mercury/.env
SEARCH_MCP_TOKEN=your-token-here
```

Then reference it in the command, using single quotes so your shell does not expand it before Mercury sees it:

```bash
mercury mcp add search --http https://mcp.example.com/mcp \
  --header 'Authorization: Bearer ${env:SEARCH_MCP_TOKEN}'
```

Mercury loads `.env` at startup and resolves the reference only when it connects, so the value never goes into `mercury.yaml`. If it sees a literal secret in the config, it warns you. If you give a server one of Mercury's own keys, such as an AI provider key, Mercury warns you too, because that server will see the key.

## Step 5: Check that it works

```bash
mercury mcp list
mercury doctor --mcp
```

`mercury mcp list` shows each server, whether it is enabled, and which tools are allowed. Secrets are masked. `mercury doctor --mcp` connects to every enabled server and reports its status.

In a chat, `/mcp` shows which servers are connected, and `/mcp tools <server>` shows the tools for one server.

## Common problems

- **The server connects, but the agent cannot use a tool.** The tool is probably not allowed. Run `mercury mcp allow` for it.
- **The test fails on a local server.** Run the command yourself in a terminal to see the error. Check that the program is installed and on your path.
- **A remote server refuses the connection.** Check the address. If it is on your own network, Mercury blocks private addresses unless you pass `--allow-private`. That opens trusted loopback and LAN addresses. It does not disable all of Mercury's network protections: link-local addresses such as cloud metadata endpoints stay blocked.

## Compatibility note

Mercury currently supports stdio and Streamable HTTP MCP servers, with MCP tools and opt-in text resources. Legacy SSE servers are not supported yet.

## Mercury Bots

MCP tools are available to Mercury's main agent, but Mercury Bots do not receive MCP tools or resources.

## Where to go next

- [Mercury Asks Before It Acts](/blog/asks-before-it-acts) explains the approval rules in more detail.
- [Agent Permissions: Least Privilege](/blog/agent-permissions-least-privilege) shows how to limit what the agent can touch.
- [What Is Mercury Code?](/blog/what-is-mercury-code) explains Mercury's coding mode.

## Sources

- Mercury Agent source: `src/capabilities/mcp/` (configuration, admin commands, manager, resources), `src/index.ts` (`mercury mcp` commands), `src/capabilities/permissions.ts` (`checkMcpTool`), `src/bots/registry-factory.ts` (Bots exclude MCP tools), and `src/utils/ssrf-guarded-fetch.test.ts` (link-local blocking).
- Mercury Agent MCP documentation: `website/docs/integrations/mcp.mdx`, also at [mercuryagent.sh/docs/integrations/mcp](https://mercuryagent.sh/docs/integrations/mcp).
- [Mercury Asks Before It Acts](/blog/asks-before-it-acts).
