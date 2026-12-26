# Dopbase for VS Code

![Dopbase for VS Code: secrets and environment variables without .env files](.github/assets/banner.png)

Use the secrets and environment variables you keep in
[Dopbase](https://dopbase.com), the self-hosted secrets manager, without `.env`
files.

Open a terminal that already has them, press F5 and your Node or Python app gets
them, run npm scripts with them, manage keys from a sidebar tree, autocomplete
variable names as you type, and see on hover whether the environment has the
variable your code reads.

The extension runs the `dopbase` CLI for everything. Values go from the CLI into
the processes that need them. Nothing is written to disk or kept in VS Code's
storage.

**[Install from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dopbase.dopbase)**,
or from a terminal:

```sh
code --install-extension dopbase.dopbase
```

![Demo: import a .env file, see its keys in the sidebar, press F5 to run with them, then hover, missing-key hints and autocomplete](.github/assets/demo.gif)

## Requirements

- The `dopbase` CLI, version 0.2.5 or later. If the extension can't find it, it
  opens a guide with the installers:

  ```sh
  curl -fsSL https://dopbase.com/install.sh | sh     # macOS and Linux
  irm https://dopbase.com/install.ps1 | iex          # Windows PowerShell
  npm install --global dopbase                       # anywhere
  ```

- A Dopbase server: your own, your team's, or Dopbase Cloud.
- A trusted workspace. The extension stays off in Restricted Mode.

## Getting started

If the folder has no `dopbase.json` yet, run **Dopbase: Set up this folder**
after signing in. It creates or picks a project and environment, can start from
a `.env` file, and writes `dopbase.json` for you to commit.

1. Open the Dopbase sidebar from the activity bar, or run **Dopbase: Switch
   server** if the project doesn't name a server.
2. Click **Sign in with email** in the sidebar, or run **Dopbase: Sign in**. It
   opens a terminal running `dopbase login`, where you sign in with your email
   and password, single sign-on, the browser, or a personal token.
3. Pick an environment from the status bar, unless the project's `dopbase.json`
   or `dopbase.toml` already chooses one.
4. Run **Dopbase: Open terminal with secrets**, or press F5.

If the project file names a server you haven't used, the CLI asks you to confirm
it once before it sends your credentials there. The status bar then reads
"confirm server", and **Dopbase: Confirm the project's server** opens the
terminal for that question.

Only your own account works here. The extension refuses runner tokens and AI
agent tokens, even though the CLI can save them.

## Features

- **Terminals.** Open a terminal that already has your secrets, or make it the
  workspace default.
- **Debugging.** F5 runs Node and Python launch configurations with your
  secrets, with no change to `launch.json`. Add `"dopbase": false` to skip one.
- **Tasks.** Run any package.json script with your secrets from **Tasks: Run
  Task**, or use the `dopbase` type in `tasks.json`.
- **Secrets tree.** Browse projects, environments and keys in the sidebar. Add,
  generate, roll back or delete a key, compare environments, and spot keys your
  code never reads.
- **`.env` import.** Import a `.env` file into Dopbase, then trash it or add it
  to `.gitignore`.
- **Hover.** See whether the environment has a variable, its version and when it
  changed.
- **Missing keys.** Variables the environment doesn't have are underlined, with
  a quick fix to add them.
- **Autocomplete.** Get stored key names after `process.env.`, `os.environ` and
  similar. Names only, never values.
- **Environment picker.** Switch environments from the status bar. Protected
  ones show a lock and ask before anything runs or changes.
- **Offline.** If the server drops, the extension keeps the names it last read
  and reconnects by itself.

## Integrations

The extension covers your editor. The same Dopbase projects and environments
also work with these.

### SDKs

Each SDK loads an environment's secrets into your app at runtime with a runner
token, so a deployed app doesn't need a `.env` file either.

| Language             | Install                          | Repository                                          |
| -------------------- | -------------------------------- | --------------------------------------------------- |
| Node.js / TypeScript | `npm install @dopbase/sdk`       | [dophq/node-sdk](https://github.com/dophq/node-sdk) |
| Python               | `pip install dopbase-sdk`        | [dophq/py-sdk](https://github.com/dophq/py-sdk)     |
| Go                   | `go get github.com/dophq/go-sdk` | [dophq/go-sdk](https://github.com/dophq/go-sdk)     |
| PHP                  | `composer require dopbase/sdk`   | [dophq/php-sdk](https://github.com/dophq/php-sdk)   |
| Rust                 | `cargo add dopbase-sdk`          | [dophq/rust-sdk](https://github.com/dophq/rust-sdk) |

For any other language, `dopbase run` starts your command with the secrets as
environment variables.

### AI coding agents

The [Dopbase skill](https://github.com/dophq/dopbase-skills) teaches Claude
Code, Cursor, Codex and other agents that read
[Agent Skills](https://agentskills.io) to run your app through `dopbase run`
instead of writing a `.env` file.

In Claude Code:

```sh
claude plugin marketplace add dophq/dopbase-skills
claude plugin install dopbase@skills
```

In other agents:

```sh
npx skills add dophq/dopbase-skills
```

Give the agent its own token, limited to one project or environment. A **Names
only** token lists secret names and can't read values. Start the agent from a
normal terminal, because one opened with your secrets passes them on to it. See
[AI agent access](https://docs.dopbase.com/guide/ai-agent-access).

## Settings

| Setting                        | Default           | What it does                                                                                                    |
| ------------------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `dopbase.path`                 | empty             | Path to the `dopbase` binary when it isn't on PATH or in an installer's folder                                  |
| `dopbase.hover.showValues`     | `true`            | Show values on hover when signed in with a personal token. User settings only, so a repository can't turn it on |
| `dopbase.debug.enabled`        | `true`            | Run Node and Python launch configurations under `dopbase run`                                                   |
| `dopbase.diagnostics.enabled`  | `true`            | Point out variables the environment doesn't have                                                                |
| `dopbase.diagnostics.ignore`   | runtime variables | Names never reported as missing                                                                                 |
| `dopbase.tree.markUnused`      | `true`            | Dim keys in the Secrets view that no code in the folder reads                                                   |
| `dopbase.dotenv.suggestImport` | `true`            | Offer to import `.env` files found in the workspace                                                             |
| `dopbase.checkForUpdates`      | `true`            | Check once a day for a newer `dopbase` CLI                                                                      |

## What the extension stores

- In workspace state: the environment you picked for each folder, and the `.env`
  files you've already been asked about.
- In global state: recent server addresses, whether the Get started guide has
  been shown, and when the CLI update check last ran.
- In memory only: key names, which keys your code reads, and revealed values for
  30 seconds.

Exports are the one exception to "nothing on disk": **Export to a file** writes
the values where you choose, after a warning.

Credentials stay with the CLI in its own config folder. The **Dopbase** output
channel lists the commands it ran and how they ended, never their output.

## Development

```sh
npm install
npm run check      # typecheck, unit tests and build
npm run package    # build a .vsix
```

Press F5 in this repository to start an Extension Development Host.

## License

Apache 2.0
