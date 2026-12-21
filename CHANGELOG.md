# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## Unreleased

## 0.2.1 - 2026-12-21

Holds up better on slow and dropped connections. 0.2.0 never reached the Marketplace, so this release also brings everything listed under 0.2.0. Still needs the `dopbase` CLI 0.2.5 or later.

### Changed

- When the server can't be reached, the Secrets view and **Pick environment** keep the last names read, and the status bar says offline and since when.
- The extension reconnects on its own after a dropped connection.
- Reads that fail on a dropped connection or a 5xx are tried once more. A change that may have reached the server says so; one that surely didn't offers **Try again**.
- **Pick environment** opens at once, refreshes make fewer CLI calls, and long actions say when the server is slow.
- A call is stopped only after 75 seconds, so a slow server that still answers isn't cut off at 20.

### Fixed

- With the server down when VS Code started, the Secrets view said you couldn't reach any environment and offered setup. It now says it can't reach the server.
- A server slower than about 3 seconds no longer shows as offline while lists still load.
- The Dopbase icon in the activity bar is drawn at the same size as VS Code's own icons.

## 0.2.0 - 2026-12-21

Adds a Secrets tree, folder setup, `.env` import, F5 for Python and Dopbase tasks. Still needs the `dopbase` CLI 0.2.5 or later, and nothing here needs a newer CLI or server.

### Added

- A **Secrets** view in the sidebar with your projects, environments and keys, each key's version and age, and keys no code in the folder reads dimmed (`dopbase.tree.markUnused`).
- Right-click a key to reveal it, set it in a terminal, have the server generate a random value that never reaches VS Code, see its history and roll back, copy its name or delete it. History and Generate are also on hover.
- Right-click an environment to add a key, use it in this window, compare it with another environment by key name, edit all its secrets in a terminal, clone it, export it to a file, or open it in the admin UI.
- **Dopbase: Set up this folder** creates or picks a project and environment, can start from a `.env` file, and writes `dopbase.json`.
- **Dopbase: Import a .env file**, with a preview first and an offer to trash or gitignore the file after. The extension offers it when it finds one (`dopbase.dotenv.suggestImport`).
- F5 on Python launch configurations (`debugpy` and `python`) runs under `dopbase run`, like Node.
- A `dopbase` task type: package.json scripts show up in **Tasks: Run Task**, and `tasks.json` entries run any command with the secrets. Tasks on a protected environment ask first.
- A daily check for a newer `dopbase` CLI (`dopbase.checkForUpdates`) and **Dopbase: Check for a newer dopbase CLI**.

### Changed

- Writes to a protected environment (set, generate, delete, roll back, import, edit, clone, export) ask first.
- The sidebar's main button in a folder without a project file is now **Set up this folder**.
- While the CLI waits on the server, the status bar shows a spinner and what it's doing, and the sidebar and Secrets views show a progress bar.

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
