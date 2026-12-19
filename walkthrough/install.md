# Install the dopbase CLI

The extension does all its work through the `dopbase` command, so it needs version 0.2.5 or later on this machine.

**macOS and Linux**

```sh
curl -fsSL https://dopbase.com/install.sh | sh
```

This puts `dopbase` in `~/.local/bin`. The extension looks there even when VS Code was opened from the Dock and doesn't have your shell's PATH.

**Windows (PowerShell)**

```powershell
irm https://dopbase.com/install.ps1 | iex
```

**With npm, on any system**

```sh
npm install --global dopbase
```

If you put the binary somewhere else, point the `dopbase.path` setting at it.
