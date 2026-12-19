# Run with your secrets

**Dopbase: Open terminal with secrets** starts your usual shell under `dopbase run`, so every command you type there has the environment's secrets. Nothing is written to disk.

**Dopbase: Make the Dopbase terminal this workspace's default** does the same for every new terminal in this workspace. VS Code keeps that choice in `.vscode/settings.json`, so keep that file out of git if teammates don't use the extension.

Press **F5** on a Node launch configuration and it runs under `dopbase run` too, with breakpoints working as usual. Add `"dopbase": false` to a configuration to leave it alone.

A terminal keeps the environment it started with. After you switch, the status bar counts the terminals still on the old one and offers to reopen them.
