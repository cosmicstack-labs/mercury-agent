# Release v1.5.7

## ☿ Mercury Agent v1.5.7

Mercury starts quietly on Windows, and bot results always have somewhere to go.

### Windows
- **No window at sign-in.** Mercury used to start in a console window that stayed open for as long as it ran. It now starts hidden, its log goes to `daemon.log` (`mercury logs`), and it is still restarted after a crash. Existing installs switch over by themselves from the next sign-in.
- **A login service left by an older install is recognised on Windows,** so `mercury setup` and `mercury doctor` can fix it.
- Together with 1.5.6: no terminal window for each command, and read-only commands like `ls` and `grep` run without asking.

### Bots
- **Results always have a folder.** When the usual folder can't be reached (macOS keeps `~/Documents` private from background apps), results go to `~/.mercury/deliverables` and Mercury tells you how to fix it.

### Fixed
- Linked skill folders appear in every skill list, and a self-hosted server without a model list no longer shows an error in the model picker.

Full notes: [mercuryagent.sh/docs/releases/1.5.7](https://mercuryagent.sh/docs/releases/1.5.7) · [changelog](https://github.com/cosmicstack-labs/mercury-agent/blob/main/CHANGELOG.md)

### Install
- **Desktop:** [mercuryagent.sh/download](https://mercuryagent.sh/download) · Mac: `curl -fsSL https://mercuryagent.sh/install-desktop.sh | sh`
- **Server / CLI:** `curl -fsSL https://mercuryagent.sh/install.sh | sh` · Windows: `irm https://mercuryagent.sh/install.ps1 | iex` · npm: `npm i -g @cosmicstack/mercury-agent`
- **Already installed:** the Update button in Mercury Desktop, or `mercury upgrade`
