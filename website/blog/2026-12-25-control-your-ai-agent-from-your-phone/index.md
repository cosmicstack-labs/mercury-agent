---
slug: control-your-ai-agent-from-your-phone
title: "How to Control Your AI Agent From Your Phone"
description: "Every way to control your AI agent from your phone with Mercury: Telegram, Discord, Slack, Signal, WhatsApp, the native apps, pairing codes and device tokens."
authors: [mercury-eng]
tags: [product, self-hosted-ai, ai-agents]
image: ./cover.jpg
keywords: [control ai agent from phone, ai agent telegram bot, ai agent on whatsapp, ai agent mobile app, remote control ai agent, mercury agent telegram, ai agent discord bot, ai agent slack bot, ai agent signal, pair phone with ai agent, self-hosted ai agent phone access, approve ai agent actions from phone]
draft: false
---

You can control your AI agent from your phone in two ways with Mercury: through a chat app you already have, or through Mercury's own iPhone and Android apps. Chat apps take a bot token and a pairing step. The native apps pair with a QR code from `/server pair`, but they aren't in the App Store or Google Play yet, so today you build them from source. This post walks through each option, what it needs, and what it can't do.

{/* truncate */}

All of them assume Mercury is running somewhere that stays on. If it isn't yet, start with [How to run an AI agent 24/7 on a spare computer](/blog/run-an-ai-agent-24-7-on-a-spare-computer).

## The options at a glance

| Option | What you need | How you pair | Auto mode |
|---|---|---|---|
| [Telegram](/docs/integrations/telegram) | A bot token from @BotFather | `/start`, then `mercury telegram approve <code>` | No |
| [Discord](/docs/integrations/discord) | A bot token and a server you admin | Pairing code, `mercury discord approve <code>` | No |
| [Slack](/docs/integrations/slack) | A Socket Mode app with bot and app tokens | First `/mercury start` becomes admin | No |
| [Signal](/docs/integrations/signal) | A spare number, macOS or Linux | `/pair`, then `mercury signal approve <code>` | No |
| [WhatsApp plugin](/docs/integrations/whatsapp) | A spare number you can afford to lose | Link as a device with a code or QR | No |
| Mercury iPhone and Android apps | An HTTPS address for Mercury, and a build of the app | QR from `/server pair`, or a device token | Yes |

Every chat channel connects outward from the machine Mercury runs on: Telegram by long polling, Slack over Socket Mode, Signal through a local `signal-cli`. You don't open a port on your router for any of them. Auto mode stays off chat apps for now ([ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)); Telegram, Discord and Slack offer Ask Me and Allow All.

## Telegram

Telegram is the channel the setup wizard offers on the first run, and the one most people start with.

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy its token.
2. Paste it when the wizard asks, or later in `mercury doctor`.
3. Send `/start` to your bot. When no admin exists yet, the bot replies with a pairing code.
4. On the computer, approve it:

```bash
mercury telegram approve <pairing-code>
```

You're now the admin. Other people who send `/start` wait as pending requests until you approve them (`mercury telegram list` shows them). Mercury only answers in private one-to-one chats; it ignores groups and channels.

What you get on the phone: streaming replies, file uploads, live task progress, and approval prompts as inline buttons. `/permissions` switches between Ask Me and Allow All, and `/stop` stops the current chat's task without touching other chats.

## Discord

Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), copy the bot token, and turn on the Message Content and Server Members intents. Invite the bot to a server you admin, then add the token in `mercury doctor`. The [Discord guide](/docs/integrations/discord) lists the exact scopes and permissions.

The first person to pair gets a pairing code and becomes admin once you run `mercury discord approve <code>` on the computer. The Discord docs page currently says `mercury discord pair <code>`. That command doesn't exist in 1.5.7; `approve` is the one in the CLI.

## Slack

Mercury uses Slack's Socket Mode, so Slack needs no public URL or certificate from you. You create a Slack app, turn on Socket Mode, and give Mercury two tokens: the `xoxb-` bot token and the `xapp-` app-level token with `connections:write`. The [Slack guide](/docs/integrations/slack) lists the bot scopes and events.

One detail to know before you share the workspace: when no admin exists, the first user who sends `/mercury start` (or `/start` in a DM) is approved as admin straight away, with no code. Send it yourself right after setup. Later requests wait for `mercury slack approve <userId>`.

## Signal

Signal runs through `signal-cli`, which Mercury downloads and manages. It needs a real phone number that can receive an SMS or call for registration, and it runs on Linux or macOS only; the [Signal guide](/docs/integrations/signal) says Windows isn't supported because `signal-cli` has no native Windows binary. Where no native binary fits, Mercury falls back to the Java build, which needs Java 17 or newer.

By default Mercury answers in a Signal group (named "Mercury" unless you change it); set private mode for one-to-one messages. To become admin, send `/pair` to the bot and run:

```bash
mercury signal approve <code>
```

As with Discord, the docs page shows `mercury signal pair`, but the CLI command is `approve`. Since 1.5.7, Signal passes images and documents to Mercury, and in group mode an admin can answer approvals and `/permissions` from the group ([release notes](/docs/releases/1.5.7)).

## WhatsApp, with a warning

WhatsApp is an optional plugin (version 0.1.1, needs Mercury 1.4.0 or newer), not a built-in channel. Install it from any chat or a shell:

```bash
mercury plugins install whatsapp
```

Setup asks which number you'll chat from, the access level (General, which is chat only, or Extended, with memory, files and tools), and then links a **spare** number as a linked device, with an 8-character pairing code or a QR code. It also does voice calls in both directions.

Read the warning in the [WhatsApp guide](/docs/integrations/whatsapp) before you start. The plugin uses an unofficial, reverse-engineered WhatsApp protocol. A WhatsApp update can break it, and automated use can get the number restricted or banned. Link a number you can afford to lose, never your main one.

## The Mercury iPhone and Android apps

Mercury has native apps for iPhone and Android, in `apps/ios` and `apps/android` in the [Mercury repository](https://github.com/cosmicstack-labs/mercury-agent). They are clients only: they connect to a Mercury running on your computer or a server and never run Mercury on the phone.

**They are not in the App Store or Google Play.** The 1.5.3 release notes say "not yet in the app stores", and as of 1.5.7 neither the docs nor the [download page](/download) links to a store listing. To use one today, you build it. The iOS README asks for Xcode 16 or newer and XcodeGen, and the project targets iOS 17. The Android app targets `minSdk` 29.

What they give you over a chat app: all three permission modes, Auto included, which chat apps don't offer ([permission modes explained](/blog/ai-agent-permission-modes-explained)); "Undo changes" under a task that changed files ([undo](/blog/undo-every-task)); and voice calls through Mercury's shared voice engine, with API keys kept on the computer.

### Pairing a phone

Mercury listens only on `127.0.0.1`, so the phone needs an HTTPS address that reaches it. The [remote access docs](/docs/desktop/remote-access) use Tailscale Serve on the computer:

```bash
tailscale serve --bg 6174
```

Then show a pairing code on the computer. In a shell:

```bash
mercury server pair
```

or type `/server pair` in the terminal chat or in Mercury Desktop. In the app, tap Connect, then "Scan to connect". The screen on the computer changes to "✓ Paired with …".

The code is 25 random characters, works once, and expires after 5 minutes. Showing it is the approval, so the phone doesn't wait for a second yes ([ADR-049](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). Ten wrong codes from one address lock it out for 15 minutes. Plain `http://` is refused unless the address is on your own network, because the apps refuse it too.

If scanning doesn't suit you, make a device token on the computer and paste it into the app under "Enter a code or token":

```bash
mercury devices add "My phone"
```

`/server token <name>` in chat does the same. The token is shown once.

There is no password anywhere in this. Since 1.5.7, devices get in only with a pairing code or a device token, both made on the computer Mercury runs on, and older app builds that only knew passwords need an update or a token ([ADR-050](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). A device unused for 30 days is signed out, and at most 10 devices can be paired. `/server devices` lists them and `/server revoke <id|name>` removes one.

## Two lighter options

**A browser.** Over the same tunnel, your phone's browser can open the web dashboard and sign in with a device token. Revoking that device signs the browser out.

**Alerts only.** If you want your phone to buzz when a bot fails or a scheduled task finishes, Mercury can send alerts to [ntfy](/docs/reference/scheduling), added in 1.5.7. It's one-way by design: Mercury posts, nothing comes back. You name the ntfy server yourself; there is no default, so alerts never go to a public server unless you choose one.

And if you don't want to run a tunnel, [Mercury Cloud](/blog/how-mercury-cloud-gives-your-local-agent-remote-access) gives you a dashboard at cloud.mercuryagent.sh over an outbound connection (`mercury cloud connect`).

## Approving things from your phone

A remote device has to ask before it does something that could take over your Mercury: turning on Allow All, opening a terminal, installing plugins, changing channel tokens and more. Mercury sends you a 5-character code, and you answer from any connected chat (`approve K7Q2M` or `deny K7Q2M`, admins only), from the terminal, or from Mercury Desktop. The device that asked can never answer its own question, and silence for 10 minutes means no.

## FAQ

### Is there a Mercury app on the App Store or Google Play?

Not yet. The iPhone and Android apps exist as source in the Mercury repository, and the release notes say they aren't in the stores. Use a chat app, or build the app yourself.

### What is the easiest way to control an AI agent from my phone?

Telegram. It takes a bot token from @BotFather, the setup wizard asks for it on the first run, and pairing is one `/start` and one `mercury telegram approve` command.

### Can I use Auto mode from Telegram?

No. Telegram, Discord and Slack offer Ask Me and Allow All. Auto mode works in the native phone apps, the terminal, Mercury Desktop and the web dashboard.

### Is the WhatsApp integration safe for my main number?

Don't use your main number. The plugin uses an unofficial protocol, and automated use can get the number restricted or banned.

### Do I need to open ports to reach my agent from my phone?

No. Chat channels connect outward, the apps reach Mercury through a tunnel such as Tailscale Serve, and Mercury Cloud uses an outbound connection.

## Sources

- Mercury docs: [Telegram](/docs/integrations/telegram), [Discord](/docs/integrations/discord), [Slack](/docs/integrations/slack), [Signal](/docs/integrations/signal), [WhatsApp](/docs/integrations/whatsapp), [remote access and security](/docs/desktop/remote-access)
- [Mercury 1.5.7 release notes](/docs/releases/1.5.7) and [1.5.3 release notes](/docs/releases/1.5.3)
- [DECISIONS.md: ADR-049, ADR-050, ADR-051, ADR-053](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)
- [Mercury source, including `apps/ios` and `apps/android`](https://github.com/cosmicstack-labs/mercury-agent)
