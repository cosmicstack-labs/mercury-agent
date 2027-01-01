# Release v1.5.8

## ☿ Mercury Agent v1.5.8

Run one task headless for scripts and benchmarks, use agents hosted on Mercury Cloud, open Mercury in a browser, and connect Mercury Desktop with a pairing code.

### Headless runs
- **`mercury run "<task>"`** runs one task with the full agent and exits: answer on stdout, `--json` for scripts, exit codes for CI. `--permissions allow-all` (the default), `auto` or `ask-me`, for that run only. Reading your keys file and the hidden-instruction guard are still refused when nobody can answer.
- **`MAX_OUTPUT_TOKENS` and `CONTEXT_WINDOW`** for every provider, and **`MERCURY_NO_UPDATE_CHECK=1`**. See [Headless runs and benchmarks](https://mercuryagent.sh/docs/reference/headless-run).

### Mercury Cloud
- **Hosted agents:** Mercury running on Mercury Cloud, online when your laptop is closed.
- **Mercury in a browser** at [cloud.mercuryagent.sh/app](https://cloud.mercuryagent.sh/app), for hosted agents and your own.
- **The bridge:** Cloud reaches a listed set of an agent's routes over its own connection; approvals still ask you on your computer, and `MERCURY_CLOUD_BRIDGE=read` or `off` narrows it. See [Hosted agents and the web app](https://mercuryagent.sh/docs/cloud/hosted-agents).

### Mercury Desktop
- **Connect with a pairing code or a device token.** A hosted agent's pairing code works in **Add a remote Mercury**; before, only `mdt_` tokens did.

### Security
- **Reading `~/.mercury/.env` asks you every time**, in every mode.
- **The bots API checks what it is sent** (#399, thanks @asyfdzakycosmic).
- **Security updates** for the libraries built into Mercury (hono, undici, ws, axios, follow-redirects and others).

Full notes: [mercuryagent.sh/docs/releases/1.5.8](https://mercuryagent.sh/docs/releases/1.5.8) · [changelog](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md)

### Install
- **Desktop:** [mercuryagent.sh/download](https://mercuryagent.sh/download) · Mac: `curl -fsSL https://mercuryagent.sh/install-desktop.sh | sh`
- **Server / CLI:** `curl -fsSL https://mercuryagent.sh/install.sh | sh` · Windows: `irm https://mercuryagent.sh/install.ps1 | iex` · npm: `npm i -g @cosmicstack/mercury-agent`
- **Already installed:** the Update button in Mercury Desktop, or `mercury upgrade`
