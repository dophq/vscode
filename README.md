# Dopbase for VS Code

![Dopbase for VS Code: secrets and environment variables without .env files](.github/assets/banner.png)

Use the secrets and environment variables you keep in [Dopbase](https://dopbase.com), the self-hosted secrets manager, without `.env` files. Open a terminal that already has them, press F5 and your Node or Python app gets them, run npm scripts with them, manage keys from a sidebar tree, autocomplete variable names as you type, and see on hover whether the environment has the variable your code reads.

The extension runs the `dopbase` CLI for everything. Values go from the CLI into the processes that need them. Nothing is written to disk or kept in VS Code's storage.

Version 0.2.0 is a preview.

## Requirements

- The `dopbase` CLI, version 0.2.5 or later. If the extension can't find it, it opens a guide with the installers:

  ```sh
  curl -fsSL https://dopbase.com/install.sh | sh     # macOS and Linux
  irm https://dopbase.com/install.ps1 | iex          # Windows PowerShell
  npm install --global dopbase                       # anywhere
  ```

- A Dopbase server: your own, your team's, or Dopbase Cloud.
- A trusted workspace. The extension stays off in Restricted Mode.

## Getting started

If the folder has no `dopbase.json` yet, run **Dopbase: Set up this folder** after signing in. It creates or picks a project and environment, can start from a `.env` file, and writes `dopbase.json` for you to commit.

1. Open the Dopbase sidebar from the activity bar, or run **Dopbase: Switch server** if the project doesn't name a server.
2. Click **Sign in with email** in the sidebar, or run **Dopbase: Sign in**. It opens a terminal running `dopbase login`, where you sign in with your email and password, single sign-on, the browser, or a personal token.
3. Pick an environment from the status bar, unless the project's `dopbase.json` or `dopbase.toml` already chooses one.
4. Run **Dopbase: Open terminal with secrets**, or press F5.

If the project file names a server you haven't used, the CLI asks you to confirm it once before it sends your credentials there. The status bar then reads "confirm server", and **Dopbase: Confirm the project's server** opens the terminal for that question.

Only your own account works here. The extension refuses runner tokens and AI agent tokens, even though the CLI can save them.

## Features

**Sidebar.** The Dopbase icon in the activity bar opens a page that shows whether you're signed in, as whom, the server and whether it answers, and the environment this window uses. Each state comes with its next step as a button: install the CLI, sign in, confirm a server, pick an environment, or open a terminal. Its sign-in buttons run `dopbase login` in a terminal like the command does, so the page never asks for a password or token.

**Status bar.** Shows the environment and a lock for a protected one. The tooltip says where the environment came from, which server is used and who is signed in. While a call is running, the status bar spins and says what it's doing, and adds a note when the server is slow to answer.

**When the server can't be reached.** The status bar reads "offline", and the Secrets view and the picker keep the names they last read, marked with the time. The extension tries again after 5, 10, 20 and 40 seconds, then once a minute while the window has focus, and right away when you switch back to the window. Click the status bar to try now. If a change fails because the server stopped answering, it may still have gone through, and the message tells you to check.

**Environments.** The picker lists only environments your account can reach. Your pick applies to this window and is never written into the project file. Without a pick, the CLI decides, including the project file's `branches` map when you switch git branches. A default saved with `dopbase env default` doesn't count on its own: hover, completion, missing-key hints and F5 stay off in a folder until it has a project file or you pick an environment in that window.

**Terminals.** **Dopbase: Open terminal with secrets** starts your shell under `dopbase run`. The **Dopbase** terminal profile does the same from the terminal's + menu, and **Dopbase: Make the Dopbase terminal this workspace's default** makes every new terminal use it. That setting lives in `.vscode/settings.json`, so keep it out of git if teammates don't use the extension. When the folder opens again, VS Code starts the window's first terminal with your usual shell, as it does for any extension's profile, and the extension tells you when that happens. Terminals you open a few seconds later use the Dopbase profile. After you switch environments, the status bar counts the terminals still on the old one, and **Dopbase: Reopen terminals on the current environment** replaces them.

**Secrets tree.** The Secrets view under the sidebar lists the projects and environments you can reach, and each key with its version and age. The environment this window uses comes first. Keys no code in the folder reads are dimmed with "not read in code" (`dopbase.tree.markUnused`), so you can spot ones that may be safe to remove. The scan looks for literal reads such as `process.env.KEY`; a name built at runtime isn't seen. Right-click a key to:

- reveal it, set it (the CLI asks for the value in a terminal and hides what you type), or have the server generate a random value that never passes through VS Code
- see its history and roll back to an earlier version, which saves the old value again as a new version
- copy its name or delete it

Right-click an environment to add a key, use it in this window, compare it with another environment by key name, edit all its secrets in a terminal (`dopbase env edit`), clone it, export it to a file, or open it in the admin UI. Writes to a protected environment ask first.

**Set up a folder.** **Dopbase: Set up this folder** picks one of your projects or creates one, picks or creates an environment, and writes `dopbase.json`. It can start from a `.env` file in the folder, and then offers to move that file to the trash.

**Importing `.env` files.** When a folder you open has a `.env` or `.env.<name>` file (templates such as `.env.example` are skipped), the extension offers once to import it. You see what will be added and changed before anything is written. Afterwards it offers to move the file to the trash or add it to `.gitignore`. **Dopbase: Import a .env file** and the Explorer's right-click menu do the same at any time. Turn the offer off with `dopbase.dotenv.suggestImport`.

**Debugging.** Node launch configurations (`node` and `pwa-node`) and Python ones (`debugpy` and `python`) run under `dopbase run` with no change to `launch.json`, and breakpoints work as usual. For Python, the interpreter runs under `dopbase run` while the debug adapter keeps using it directly. Add `"dopbase": false` to a configuration to leave it alone. Folders without a project file or a picked environment are never touched.

**Tasks.** **Tasks: Run Task** lists the folder's package.json scripts under **dopbase**, each running under `dopbase run`. Any command works in `tasks.json`:

```json
{ "type": "dopbase", "command": "npm", "args": ["run", "migrate"], "label": "migrate" }
```

Set `"environment"` on a task to run it against another environment than the window's. A task on a protected environment asks before it starts. As a `preLaunchTask`, the debugger waits until the command finishes; Cancel stops the task, and VS Code then asks whether to debug anyway.

**CLI updates.** Once a day the extension checks whether a newer `dopbase` CLI is out and says so once per version (`dopbase.checkForUpdates`). **Dopbase: Check for a newer dopbase CLI** checks now.

**Hover.** Hover a variable your code reads (`process.env.KEY`, `os.environ["KEY"]`, `os.Getenv("KEY")`, `env::var("KEY")`, `ENV["KEY"]` and others) to see whether the environment has it, its version and when it changed.

- With a personal token, hover also shows the value. Turn that off with `dopbase.hover.showValues` or **Dopbase: Show or hide values on hover**.
- With a login, hover shows **Reveal value**, which runs `dopbase secret get --reveal` in a terminal that stays open until you press Enter, because the CLI asks for your password each time.
- In a protected environment, values only show when you click Reveal.

**Missing keys.** A variable the environment doesn't have gets an Information squiggle and an **Add to Dopbase** quick fix, which runs `dopbase secret set` with its masked prompt. Common runtime variables such as `PORT` and `NODE_ENV` are skipped; change the list with `dopbase.diagnostics.ignore`.

**Completion.** After `process.env.` and the other accessors, completion lists the stored key names. Names only.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `dopbase.path` | empty | Path to the `dopbase` binary when it isn't on PATH or in an installer's folder |
| `dopbase.hover.showValues` | `true` | Show values on hover when signed in with a personal token. User settings only, so a repository can't turn it on |
| `dopbase.debug.enabled` | `true` | Run Node and Python launch configurations under `dopbase run` |
| `dopbase.diagnostics.enabled` | `true` | Point out variables the environment doesn't have |
| `dopbase.diagnostics.ignore` | runtime variables | Names never reported as missing |
| `dopbase.tree.markUnused` | `true` | Dim keys in the Secrets view that no code in the folder reads |
| `dopbase.dotenv.suggestImport` | `true` | Offer to import `.env` files found in the workspace |
| `dopbase.checkForUpdates` | `true` | Check once a day for a newer `dopbase` CLI |

## What the extension stores

- In workspace state: the environment you picked for each folder, and the `.env` files you've already been asked about.
- In global state: recent server addresses, whether the Get started guide has been shown, and when the CLI update check last ran.
- In memory only: key names, which keys your code reads, and revealed values for 30 seconds.

Exports are the one exception to "nothing on disk": **Export to a file** writes the values where you choose, after a warning.

Credentials stay with the CLI in its own config folder. The **Dopbase** output channel lists the commands it ran and how they ended, never their output.

## Development

```sh
npm install
npm run check      # typecheck, unit tests and build
npm run package    # build a .vsix
```

Press F5 in this repository to start an Extension Development Host.

## License

Apache 2.0
