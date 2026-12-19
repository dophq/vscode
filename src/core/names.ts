/**
 * An environment reference as the CLI takes it: `project/environment`, an
 * environment name or an `env_…` id. Project files are repository content,
 * so a value that starts with `-` would reach the CLI as a flag (for
 * example `--server=…`, which skips the server trust prompt). Server-side
 * names are lowercase slugs; this is looser on purpose and only rejects
 * what could be read as a flag, a path or markup.
 */
const ENV_REF = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)?$/;

/** A secret key, as `dopbase secret set` accepts it. */
const SECRET_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isEnvironmentRef(value: string): boolean {
  return value.length <= 200 && ENV_REF.test(value);
}

export function isSecretKey(value: string): boolean {
  return value.length <= 200 && SECRET_KEY.test(value);
}

/**
 * The command line for npm's `dopbase.cmd` shim on Windows, which Node can
 * only start through cmd.exe. Node joins the file and arguments with spaces
 * and no quoting, so a path like `C:\Users\First Last\…` splits in two.
 * Quoting each part fixes that; callers reject arguments that hold `"` or
 * other cmd.exe syntax first.
 */
export function cmdCommandLine(file: string, args: string[]): string {
  return [file, ...args].map((part) => `"${part}"`).join(" ");
}
