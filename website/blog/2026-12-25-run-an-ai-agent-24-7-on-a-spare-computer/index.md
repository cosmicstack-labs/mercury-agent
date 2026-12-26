---
slug: run-an-ai-agent-24-7-on-a-spare-computer
title: "How to Run an AI Agent 24/7 on a Spare Computer"
description: "Turn a spare Mac, Linux box or Windows PC into an always-on AI agent with Mercury: install, background service, logs, sleep settings and remote access."
authors: [mercury-eng]
tags: [runtime, self-hosted-ai, ai-agents]
image: ./cover.jpg
keywords: [run ai agent 24/7, always on ai agent, ai agent on spare computer, self-hosted ai agent, ai agent home server, run ai agent as a service, mercury service install, keep computer awake for ai agent, ai agent raspberry pi, ai agent background service, launchd systemd task scheduler agent]
draft: false
---

To run an AI agent 24/7, you need three things: a machine that stays on, a process that comes back after a crash or a reboot, and a way to reach it when you're not at the desk. An old laptop or a mini PC is enough for Mercury, because the heavy work happens at your model provider. This guide sets it up step by step on macOS, Linux or Windows, using only commands that exist in Mercury 1.5.7.

{/* truncate */}

If you want to know what goes wrong once it's running unattended, read [Running an agent overnight](/blog/running-an-agent-overnight) after this one.

## Step 1: install Mercury on the spare computer

On a headless machine, use the command-line installer. It downloads the standalone binary for your OS and CPU, checks its SHA-256 against the release's `checksums.txt`, and puts it in `~/.mercury/bin` ([installation docs](/docs)).

```bash
# macOS or Linux
curl -fsSL https://mercuryagent.sh/install.sh | sh
```

```powershell
# Windows
irm https://mercuryagent.sh/install.ps1 | iex
```

If the machine already has Node.js 22 or newer, the npm package works too:

```bash
npm i -g @cosmicstack/mercury-agent
```

Standalone binaries exist for macOS arm64 and x64, glibc Linux x64 and arm64, and Windows x64. Alpine, Termux and Windows on ARM use the npm route. The Linux arm64 binary covers 64-bit Raspberry Pi 4 and 5 ([Linux platform guide](/docs/getting-started/platforms/linux)).

If the spare computer has a screen and you'd rather click, [Mercury Desktop](/download) installs the same runtime for you.

## Step 2: run the setup wizard

```bash
mercury
```

The first run asks for your name, the agent's name, one or more model providers with their keys, a default model, and optionally a Telegram bot token ([first-time setup](/docs/getting-started/setup)). You can rerun it later with `mercury setup`, or with `mercury doctor`, which fills in your current values. Other channels are turned on from `mercury doctor`.

When the wizard finishes, Mercury puts itself in the background and installs a login service in the same step. You'll see this:

```text
  ✓ Mercury is running in background (PID: …)
  ✓ Auto-starts on login. Auto-restarts on crash.
```

If that step was skipped or failed, install the service yourself:

```bash
mercury service install
mercury service status
```

`mercury up` does both at once: it installs the service if it's missing and starts the background process.

## Step 3: understand what the service does on each OS

`mercury service install` picks the native mechanism. This is what it writes, from `src/cli/service.ts`.

### macOS: a LaunchAgent

The file is `~/Library/LaunchAgents/com.cosmicstack.mercury.plist`, with `RunAtLoad` and `KeepAlive` set so launchd restarts Mercury when it exits with an error. Output goes to `~/.mercury/daemon.log`, errors to `~/.mercury/daemon-error.log`. A LaunchAgent belongs to your user, so it starts when you sign in. A Mac that reboots after a power cut runs nothing until it reaches a signed-in session.

### Linux: a systemd user unit

The file is `~/.config/systemd/user/mercury.service`, with `Restart=on-failure` and `RestartSec=5`, and logs appended to the same two files. The installer runs `systemctl --user enable` and then `restart`, so a reinstall picks up a new binary.

It also runs `loginctl enable-linger` for your user. That matters on a headless box. The [loginctl manual](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) says lingering means "a user manager is spawned for the user at boot and kept around after logouts". Without it, your user services stop when you log out of SSH. If the installer prints "Enable linger failed", run the command it suggests:

```bash
sudo loginctl enable-linger $USER
```

### Windows: a hidden logon task

Mercury registers a Task Scheduler task named `MercuryAgent` that runs at sign-in with your normal privileges, with no elevation prompt. The task definition sets:

- restart on failure, 3 tries, 1 minute apart;
- no execution time limit (`PT0S`), because the default would stop the task after 72 hours;
- keep running on battery, and don't refuse to start on battery;
- one copy at a time.

Since 1.5.7 the task starts Mercury through PowerShell with a hidden window, and the log goes to `daemon.log` instead of a console window that stayed open ([1.5.7 release notes](/docs/releases/1.5.7)). An existing install updates its task the first time 1.5.7 starts. Commands Mercury runs no longer open a terminal window of their own either.

One exception: when Windows refuses a logon task for a standard (non-admin) user, Mercury falls back to an entry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. That entry starts Mercury at sign-in but has no restart-on-failure. `mercury service status` tells you which one you got ("Task Scheduler logon task" or "HKCU Run entry"), and running `mercury service install` as an Administrator upgrades the Run entry to the task.

### Inside the process

On every OS, the background process also runs a watchdog. If Mercury crashes, it restarts itself with a growing delay, and it gives up after 10 crashes in 60 seconds so a broken config doesn't spin forever (`src/cli/watchdog.ts`). At that point the OS service takes over, where there is one.

## Step 4: check the logs

```bash
mercury logs
```

This prints the last 100 lines of `~/.mercury/daemon.log`. For a quick health check:

```bash
mercury status
mercury doctor
```

The day-to-day controls are `mercury stop`, `mercury start` and `mercury restart`. To remove the login service, run `mercury service uninstall`. The [daemon mode docs](/docs/daemon-mode/daemon-mode) and [system service docs](/docs/daemon-mode/system-service) list the rest.

## Step 5: keep the computer awake

A service can't run on a sleeping machine. Each OS has its own setting.

**macOS.** Apple's [sleep and wake settings guide](https://support.apple.com/guide/mac-help/mchle41a6ccd/mac) covers both kinds of Mac. On a desktop Mac, open System Settings, then Energy, and turn on "Prevent automatic sleeping when the display is off" and "Wake for network access". On a MacBook, open System Settings, then Battery, then Options, and turn on "Prevent automatic sleeping on power adapter when the display is off". That one only applies while the laptop is plugged in.

**Windows.** Microsoft's [power and sleep guide](https://support.microsoft.com/en-us/windows/how-to-adjust-power-and-sleep-settings-in-windows-26f623b5-4fcc-4194-863d-b824e5ea7679) puts the setting under Start, Settings, System, Power & battery, "Screen, sleep, & hibernate timeouts". Change "Make my device sleep after" for when the PC is plugged in. To see what is currently keeping a PC awake, `powercfg /requests` lists the power requests that "prevent the computer from automatically powering off the display or entering a low-power sleep mode" ([powercfg reference](https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options)).

**Linux laptops.** Closing the lid suspends by default. The [logind.conf manual](https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html) says `HandleLidSwitch=` defaults to `suspend`, and that `ignore` means logind never handles the event. It recommends a drop-in file over editing the main config:

```ini title="/etc/systemd/logind.conf.d/lid.conf"
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
```

Note that `HandleLidSwitchExternalPower=` is ignored unless you set it explicitly, and docked systems already default to `ignore`.

## Step 6: reach it from somewhere else

Mercury listens only on `127.0.0.1`, so nothing on the network can reach it until you choose a way in. There are three.

**A chat app.** Telegram, Discord, Slack, Signal and the WhatsApp plugin connect outward from the spare computer, so you don't open any ports. Turn one on in `mercury doctor`. The phone guide covers each: [How to control your AI agent from your phone](/blog/control-your-ai-agent-from-your-phone).

**Your own tunnel and device pairing.** With Tailscale on the spare computer and your other devices, the [remote access docs](/docs/desktop/remote-access) give this:

```bash
tailscale serve --bg 6174
mercury server pair
```

6174 is Mercury's default port. `mercury server pair` draws a QR code in text characters, so it works over SSH in an 80×24 terminal. The code works once, for 5 minutes. There is no password to set: since 1.5.7 devices connect with a pairing code or a device token (`/server token <name>`), and Mercury deletes the old password hash on start ([ADR-050](https://github.com/cosmicstack-labs/mercury-agent/blob/main/DECISIONS.md)). Run `mercury doctor --security` afterwards to check how requests reach it.

**Mercury Cloud.** If you'd rather not run a tunnel at all:

```bash
mercury cloud connect
```

Mercury keeps an outbound WebSocket to the Cloud backend, with heartbeats and automatic reconnect, and you manage the agent from [cloud.mercuryagent.sh](https://cloud.mercuryagent.sh). The details are in [How Mercury Cloud gives your agent remote access](/blog/how-mercury-cloud-gives-your-local-agent-remote-access).

## Power and hardware

- **Plug it in.** A laptop running on battery will eventually die, and the macOS laptop setting above only works on the adapter.
- **Pick a machine for its memory and its idle power, not its speed.** With a cloud model provider, Mercury mostly waits on the network. Running a local model is different: a local provider such as Ollama, or Rapid-MLX on Apple Silicon (added in 1.5.7, `http://127.0.0.1:8000/v1` by default), puts the model on the same machine, and then the hardware matters.
- **Plan for reboots.** On macOS and Windows the service starts at sign-in, so the machine has to reach a signed-in session after a power cut. On Linux, lingering removes that requirement.
- **Give it a permission mode you trust unattended.** Scheduled tasks run in Allow All, with the injection guard still in force. [AI agent permissions explained](/blog/ai-agent-permission-modes-explained) covers what that means.

## FAQ

### Can I run an AI agent on a Raspberry Pi?

Yes, with a 64-bit OS. Mercury publishes a Linux arm64 binary, and the [lightweight devices guide](/docs/getting-started/platforms/termux) has a Raspberry Pi section. Keep the model in the cloud unless the board can carry a local one.

### Does the agent keep running after I log out?

On Linux, yes, once lingering is enabled; Mercury's installer tries to turn it on. On macOS and Windows, the service is tied to your signed-in session.

### How do I see what my AI agent did overnight?

`mercury logs` shows the last 100 lines of the daemon log. The security log is `~/.mercury/security/audit.jsonl`, and `/server log` shows its latest entries.

### Do I need to open a port on my router?

No. Chat apps and Mercury Cloud connect outward, and Tailscale Serve keeps access inside your tailnet.

## Sources

- [Mercury installation](/docs), [system service](/docs/daemon-mode/system-service) and [daemon mode](/docs/daemon-mode/daemon-mode) docs
- [Mercury remote access docs](/docs/desktop/remote-access) and [Mercury Cloud docs](/docs/cloud/mercury-cloud)
- [Mercury 1.5.7 release notes](/docs/releases/1.5.7)
- [`src/cli/service.ts`](https://github.com/cosmicstack-labs/mercury-agent/blob/main/src/cli/service.ts)
- [Apple: Set sleep and wake settings for your Mac](https://support.apple.com/guide/mac-help/mchle41a6ccd/mac), checked 2026-12-25
- [Microsoft: How to adjust power and sleep settings in Windows](https://support.microsoft.com/en-us/windows/how-to-adjust-power-and-sleep-settings-in-windows-26f623b5-4fcc-4194-863d-b824e5ea7679), checked 2026-12-25
- [Microsoft: Powercfg command-line options](https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options), checked 2026-12-25
- [systemd: loginctl](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) and [logind.conf](https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html) manuals, checked 2026-12-25
