# Pick your server

Dopbase runs on your own machine, on a server your team runs, or on Dopbase Cloud. Use **Dopbase: Switch server** to choose one. It runs `dopbase connect`, so your terminals and the extension agree on where secrets come from.

Each server keeps its own sign-in, so switching back and forth doesn't sign you out.

Two things win over the server you pick here, and the extension tells you when either applies:

- a `server` entry in the project's `dopbase.json` or `dopbase.toml`
- `DOPBASE_SERVER` set in the environment VS Code started from

Remote servers need `https://`. Plain `http://` only works for `localhost`.
