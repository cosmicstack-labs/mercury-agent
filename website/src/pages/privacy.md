---
title: Privacy Policy
description: What the Mercury apps for Android, iPhone and Apple Watch do with your data. Cosmic Stack runs no account and collects nothing.
---

# Privacy Policy

**Mercury for Android, iPhone and Apple Watch** · Last updated 4 December 2026

Mercury is an AI agent that you run yourself, on your own computer or server. The Mercury phone and
watch apps are remote controls for that Mercury. This policy explains what the apps do with your
data. It is published by Cosmic Stack, the developer of Mercury.

## The short version

- **Cosmic Stack collects nothing.** There is no Mercury account, no analytics, no advertising and
  no tracking in the apps. We do not receive, store, sell or share your data, unless you choose to
  email us a report about a reply.
- **Your data goes to the Mercury you connect to,** which you run and control. You choose where
  it runs and how long it keeps things.
- **The AI provider you configured in your Mercury** (for example OpenAI, Google or Anthropic)
  processes your conversations and voice under its own privacy policy.

## What the apps send, and where

When you pair the app with your Mercury (by scanning its QR code or entering its address and a
device token), the app talks only to that Mercury:

- **Messages and attachments.** What you type, and any photos or files you choose to attach, are sent
  to your Mercury so it can answer and act on them. Your Mercury stores your conversations; you can
  delete any conversation in the app.
- **Voice.** When you dictate or start a voice call, the app uses the microphone only while you are
  dictating or on the call. The audio goes to your Mercury, or directly to the voice AI provider
  your Mercury is set up with, using a short-lived key your Mercury issues for that call. If your
  Mercury has no speech service, dictation uses your phone's built-in speech recognition, which
  is provided by your phone's maker under its own policy.
- **Notifications.** To tell you when a task finishes or needs you, the app keeps a connection to
  your Mercury and registers this device with it (a device name and the app's capabilities, such as
  whether it can take calls). Notifications are shown by the app itself; no push service run by us is
  involved.
- **Device token.** The token that lets the app reach your Mercury is stored on the device,
  encrypted with a key held by the operating system's secure key store.

- **Reports.** If you report a reply (the flag under it), your email app opens with that reply in a
  message to Cosmic Stack. Nothing is sent unless you send that email. We use reports only to look
  into the problem, and delete them when we're done.

Connections to a Mercury on the internet use HTTPS. Plain HTTP is allowed only for addresses on your
own local network, such as a Mercury on your home computer.

## Permissions

- **Microphone:** dictation and voice calls, only while you use them.
- **Camera:** scanning your Mercury's pairing QR code. On Android this uses Google's code scanner in
  Google Play services; the app does not receive camera images.
- **Notifications:** telling you when Mercury finishes, needs you, or calls you.
- **Phone calls (self-managed):** voice calls with Mercury behave like a call, so headsets, the
  car and incoming phone calls work with them. The app does not read your call log or contacts and
  cannot make phone calls.
- **Foreground service:** keeps the call, or a task you started, connected while the app is in the
  background, with a notification shown the whole time.

## Third parties

- **Your AI provider**, chosen and configured by you in your Mercury, receives the content you send
  to Mercury and the audio of voice calls.
- **Google Play services** provides the QR code scanner on Android and may collect basic diagnostic
  information about it, as described in Google's own policies.

No other third party receives data from the apps.

## Children

The apps are not directed at children under 13 and are not designed to be used by them.

## Your choices and deleting your data {#your-choices}

Everything the Mercury Agent app sends is kept on your own Mercury, not by Cosmic Stack, so you
can delete it yourself at any time:

1. **Delete a conversation:** in the app, open the chat list, swipe a chat to the left, or
   long-press it and choose **Delete**. It is deleted from your Mercury, with its messages.
2. **Remove this phone from your Mercury:** in the app, go to **Settings › Disconnect this phone**,
   or edit a Mercury in the switcher and choose **Remove this Mercury**. This deletes the device
   token from the phone and revokes it on your Mercury.
3. **Delete everything on the phone:** uninstall the app. This removes the saved connections,
   tokens and settings it kept on the device.
4. **Delete everything on your Mercury:** remove Mercury's data folder (`~/.mercury`) on the
   computer or server it runs on.

Cosmic Stack holds no data about you to delete, except a report you chose to email us. To have a
report deleted, write to [mercury@cosmicstack.org](mailto:mercury@cosmicstack.org) and we will
delete it within 30 days.

## Changes

If this policy changes, we will update this page and the date at the top.

## Contact

Questions about privacy: [mercury@cosmicstack.org](mailto:mercury@cosmicstack.org).
