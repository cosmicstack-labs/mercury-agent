# Release v1.5.7

## ☿ Mercury Agent v1.5.7

Undo any task in one step, Auto mode that stops interrupting, memory that recalls by meaning, and Windows that works like macOS. 1.5.7 includes everything planned for 1.5.6, which was not published on its own.

### Before you update: no more passwords
- **Mercury has no password any more.** Connect phones and Mercury Desktop on another computer with a QR code (`/server pair`, or "Pair a phone" in Desktop's Settings) or a device token (`/server token <name>`). Open the dashboard on this computer with `mercury web`.
- **Older phone and Desktop builds that only sign in with a password can't connect** until they're updated or given a device token. Browser sessions keep working until they expire (7 days).

### Undo
- **Take back what a task did, in one step:** the files it edited or deleted, the files and folders it created, and its local commits. "Undo changes" in Desktop and the phone apps, `/undo` in every chat, `mercury undo list` in the terminal. Anything that can't be undone, such as a sent message or a push, is listed.

### Auto mode
- **A permission mode between Ask Me and Allow All.** Mercury checks plainly safe steps itself and a reviewer decides the rest, so ordinary work goes ahead without interrupting you. In a test of 70 decisions it got all 70 right and blocked every harmful action.

### Memory
- **Recall by meaning:** Mercury finds related memories even when the words differ, using the provider you already have (or a local Ollama). `mercury doctor --memory` shows which mode is on.

### Windows
- **No window at sign-in, and none for each command.** Mercury starts hidden at sign-in, its log goes to `daemon.log` (`mercury logs`), and it is still restarted after a crash; existing installs switch over by themselves from the next sign-in. Commands it runs no longer open a terminal window.
- **Read-only commands like `ls` and `grep` run without asking,** as on macOS (with Git for Windows installed), and Mercury writes commands for cmd.exe instead of failing with bash ones.

### Also new
- **Providers:** Amazon Bedrock, OpenRouter, Rapid-MLX (local, Apple Silicon); the web model picker lists every model an OpenAI-compatible server offers.
- **Alerts to ntfy,** plugins that draw their own dashboard blocks, and Signal images and documents.
- **Bot results always have a folder:** when macOS keeps `~/Documents` private from background apps, results go to `~/.mercury/deliverables` and Mercury tells you how to fix it.
- **`npm install` is about 7× smaller** (27 MB instead of 177 MB) and starts faster.
- **Security:** a shell blocklist that can't be dodged by respelling a command, stricter checks on requests to internal addresses, and the file tools can't read your sign-in files.
- **Fixes:** soul files (`taste.md`, `heartbeat.md`) reach the model, the retired default Anthropic model, Spotify reconnects, linked skill folders, bots that save results without freezing Mercury.

Thanks to @SeashoreShi, @asyfdzakycosmic, @tournierjc, @sheawinkler, @rolandasr, @parz1val-t, @raullenchai, @alialrikabi313, @sivasaiboggu, @junwen-lu, @shaikn6, @jihtsan, @cc-bb-aa and @AyhamJo7.

Full notes: [1.5.7](https://mercuryagent.sh/docs/releases/1.5.7) and [1.5.6](https://mercuryagent.sh/docs/releases/1.5.6) · [changelog](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md)

### Install
- **Desktop:** [mercuryagent.sh/download](https://mercuryagent.sh/download) · Mac: `curl -fsSL https://mercuryagent.sh/install-desktop.sh | sh`
- **Server / CLI:** `curl -fsSL https://mercuryagent.sh/install.sh | sh` · Windows: `irm https://mercuryagent.sh/install.ps1 | iex` · npm: `npm i -g @cosmicstack/mercury-agent`
- **Already installed:** the Update button in Mercury Desktop, or `mercury upgrade`
