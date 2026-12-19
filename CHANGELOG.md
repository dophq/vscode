# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## Unreleased

## 0.1.0 - 2026-12-19

First preview release. Needs the `dopbase` CLI 0.2.5 or later.

### Added

- A Dopbase sidebar in the activity bar that shows who is signed in, the server and the environment, with buttons for the next step.
- **Dopbase: Sign in** and **Sign out** run `dopbase login` and `dopbase logout`. Only your own login or personal token is accepted; runner and AI agent tokens are refused.
- **Dopbase: Switch server** runs `dopbase connect`, asks first before a plain `http://` server off this machine, and says when `DOPBASE_SERVER` or a project file overrides it.
- A status bar item with the environment, its source, the server and who is signed in, plus **Dopbase: Pick environment** for this window only. Folders with neither a project file nor a pick are left alone.
- **Dopbase: Open terminal with secrets** and a **Dopbase** terminal profile that start your shell under `dopbase run`, with a count of terminals left on an old environment.
- F5 on Node launch configurations runs under `dopbase run`. Set `"dopbase": false` on a configuration, or `dopbase.debug.enabled`, to opt out.
- Hover on `process.env.KEY` and the same reads in Python, Go, Rust, Ruby, PHP, Java and C#: version, last change, and the value with a personal token (`dopbase.hover.showValues`, a user-only setting).
- Completion of stored key names, and an Information diagnostic with an **Add to Dopbase** quick fix for keys the environment doesn't have (`dopbase.diagnostics.ignore`).
- **Dopbase: Confirm the project's server** for a project file that names a server the CLI hasn't been told to trust.
- Protected environments ask before a terminal or debug session starts and never show values on hover.
- A Get started walkthrough and an install picker when the CLI isn't found; `dopbase.path` points at a CLI elsewhere.
