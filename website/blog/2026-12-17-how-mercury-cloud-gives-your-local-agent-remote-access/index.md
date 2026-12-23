---
slug: how-mercury-cloud-gives-your-local-agent-remote-access
title: "How Mercury Cloud Gives Your Agent Remote Access"
description: "Mercury Cloud lets you remotely reach a Mercury Agent running on your own machine without opening ports, configuring a reverse proxy, or managing certificates."
authors: [tashiriskhan]
tags: [cloud, self-hosted-ai]
image: ./cover.jpg
keywords: [mercury cloud, mercury agent remote access, remote ai agent, access mercury remotely, self-hosted ai agent remote access]
date: 2026-12-22
---

Your Mercury Agent can run on your own computer. That keeps your files and prompts close to you. The catch is reaching it from somewhere else. Mercury Cloud solves that without opening ports on your router. For the whole product, see our [Mercury Agent features guide](/blog/mercury-agent-features).

{/* truncate */}

## The short version

Mercury Cloud is a hosted backend. Your local Mercury connects to it, and the connection starts from your machine. You never point the internet at your home network.

```text
Your phone or browser
        |
        v
Mercury Cloud
        ^  secure WebSocket, opened by your Mercury
        |
Mercury Agent on your machine
        |
        v
Your local files, tools and memory

No inbound port required
```

## What Mercury Cloud does not do

Mercury Cloud does not move your agent into the cloud. The agent still runs on the machine where Mercury is installed. If that machine sleeps, the agent sleeps too. Cloud gives you a way in, not a new place to run.

That is why Cloud suits an agent on a home server, a small VPS, a Termux device, or a computer that stays awake while you are away.

## How the connection works

Mercury listens only on your own machine, so nothing outside can reach it directly. Mercury Cloud works the other way around:

1. Your Mercury opens a secure WebSocket connection to Mercury Cloud.
2. It sends a heartbeat every 30 seconds to show it is alive.
3. If the connection drops, Mercury reconnects on its own. It retries with increasing delays between attempts, backing off to about one minute, and keeps trying after that.

Because the connection starts from your computer, you need no port forwarding, reverse proxy, DNS record or certificate.

## Pair your agent once

Pairing takes one command:

```bash
mercury cloud connect
```

Mercury prints a pairing URL and a short code, and opens the URL in your browser. Sign in there and approve the pairing. Mercury waits up to five minutes for approval. If that runs out, run the command again.

Once paired, Mercury saves its credentials and starts a background daemon. The daemon keeps the connection alive after you close the terminal.

If your plan has no free agent slot, Mercury shows how many slots are in use. It then gives you an upgrade link, or tells you to remove an existing agent from Mercury Cloud and run the command again.

To disconnect, run `mercury cloud disconnect`. It clears the Cloud credentials and switches back to your own provider keys.

## What Mercury stores

Mercury Cloud uses three credentials. You do not need to manage them by hand:

- **JWT.** A short-lived token that Mercury rotates before it expires.
- **Refresh token.** It is single-use. Each renewal issues a new one.
- **Agent API key.** It is long-lived. If the refresh token ever fails, Mercury uses this key to get fresh credentials, so it recovers without browser pairing.

## What you can do remotely

Once paired, the Mercury Cloud dashboard at [cloud.mercuryagent.sh](https://cloud.mercuryagent.sh) gives you a remote interface to the Mercury on your machine. From it you can send messages, install skills, view memory, and monitor agent status and WebSocket health.

The work still happens on your paired Mercury. The dashboard talks to it over the Cloud WebSocket.

## Cloud models

Mercury Cloud also provides models. You choose one when you pair, and you can switch later. Run `/cloud models` to list the models your plan includes, and `/cloud use <model-id>` to switch. For the full picture of which providers and models Mercury supports, read the Mercury Agent model guide, [Which AI models does Mercury Agent support?](/blog/which-ai-models-does-mercury-agent-support)

## Cloud memory is separate from your local Second Brain

Your local Second Brain is stored on your machine. A paired Cloud agent can also search the shared memory pool for context from your other agents. That search runs after local recall, has a short timeout, and fails open: if Cloud is slow or unreachable, the chat turn goes ahead with local context only. Results are cached for five minutes per query.

Shared Learning is the other direction, and it is off by default. When you turn it on, memories you save explicitly and memories extracted from bot conversations are marked shareable. Beliefs Mercury learns on its own stay private unless you mark them shareable. For how the local memory works, read [How Mercury Agent memory works](/blog/how-mercury-agent-memory-works).

## Mercury Cloud vs direct remote access

These two solve related problems in different ways.

**Mercury Cloud:** your local Mercury makes an outbound connection to Mercury Cloud. No tunnel or inbound port is required.

**Direct remote access:** Mercury Desktop connects to another Mercury that is reachable, commonly through a private tunnel such as Tailscale or Cloudflare Tunnel. New devices need your approval, and sensitive actions from a remote device can ask for approval each time. The details are in [Remote access and security](https://mercuryagent.sh/docs/desktop/remote-access) and in the [Mercury 1.5](/blog/mercury-1-5) and [Mercury Desktop tour](/blog/mercury-desktop-tour) posts.

## Without Mercury Cloud

Mercury Cloud is a separate service. Your Mercury can run on your machine without it, using your own provider keys. Without Cloud, you do not get the Cloud connection, the remote dashboard, Cloud models, or the shared memory pool.

If you want your Mercury to stay on your machine and nothing else, you do not need Mercury Cloud.

## Next steps

- Run `mercury cloud connect` to pair your agent.
- Read [how Mercury asks before it acts](/blog/asks-before-it-acts) to see which actions wait for your approval.
- Read the [Mercury Desktop tour](/blog/mercury-desktop-tour) to connect the app to a Mercury on another machine.

## Sources

- [Mercury Cloud docs](https://mercuryagent.sh/docs/cloud/mercury-cloud)
- [Mercury Cloud](https://mercuryagent.sh/cloud)
- [Mercury Cloud dashboard](https://cloud.mercuryagent.sh)
- [Mercury Bots](https://mercuryagent.sh/blog/mercury-bots)
- [Remote access and security (Mercury Desktop docs)](https://mercuryagent.sh/docs/desktop/remote-access)
- [How Mercury Agent memory works](/blog/how-mercury-agent-memory-works)
- [Mercury 1.5](/blog/mercury-1-5)
- [Mercury Desktop tour](/blog/mercury-desktop-tour)
- [How Mercury asks before it acts](/blog/asks-before-it-acts)
