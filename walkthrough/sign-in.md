# Sign in as yourself

**Dopbase: Sign in** opens a terminal running `dopbase login`. You can:

- sign in with your email and password, or with single sign-on if your server uses it
- approve the sign-in in the Admin UI in your browser
- paste your own personal token (it starts with `dpp_`)

Your password or token goes straight to the CLI. The extension never sees it and stores nothing.

The extension only works with your own account. Runner tokens and AI agent tokens are made for CI and agents, so it refuses them and asks you to sign in as yourself.

With a personal token, hovering over a variable shows its value. With a login, hover shows a Reveal link instead, because the CLI asks for your password each time it shows a value.
