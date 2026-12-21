import { connectionFailure, type ConnectionFailure } from "./connection";

/**
 * A failed `dopbase --json` call. The CLI prints, on stderr,
 * `{"success":false,"error":{"CLI_ERROR":"SERVER_CODE: message"}}`; most
 * failures share the `CLI_ERROR` key, so `serverCode` carries the code the
 * server put in front of the message when there is one.
 */
export class CliError extends Error {
  constructor(
    message: string,
    readonly cliCode: string | undefined,
    readonly serverCode: string | undefined,
    readonly exitCode: number | null,
    /** The extension stopped the call because it ran too long. */
    readonly killed = false,
  ) {
    super(message);
    this.name = "CliError";
  }

  /** How the call failed to reach the server, if that's why it failed. */
  get connection(): ConnectionFailure | undefined {
    return connectionFailure(this.message, this.killed);
  }

  // 0.2.5 gives these cases no codes of their own, so they are matched on
  // the CLI's wording. Stable codes in `--json` errors are planned upstream.

  /** "http://… isn't trusted yet. Run a dopbase command here in a terminal…" */
  get needsTrust(): boolean {
    return /isn't trusted yet|trust this server/i.test(this.message);
  }

  /** "interactive login requires a terminal", or a token the server refused. */
  get needsSignIn(): boolean {
    return (
      /^(AUTHENTICATION_REQUIRED|TOKEN_(INVALID|EXPIRED|REVOKED)|SESSION_(EXPIRED|INVALID))$/.test(this.serverCode ?? "") ||
      /login requires a terminal|not (signed|logged) in/i.test(this.message)
    );
  }

  /**
   * The command wants a person: "interactive password confirmation is
   * required … Run this in a terminal", or a confirmation that needs --yes.
   * The caller runs it again in a terminal, where the CLI asks.
   */
  get needsTerminal(): boolean {
    return /run this in a terminal|confirmation is required/i.test(this.message);
  }

  /** "AUTHORIZATION_DENIED: Your access to this environment does not allow this." */
  get forbidden(): boolean {
    return /^(AUTHORIZATION_DENIED|TOKEN_SCOPE_INVALID|FORBIDDEN)$/.test(this.serverCode ?? "");
  }
}

export function firstLine(text: string): string {
  return text.trim().split(/\r?\n/)[0] ?? "";
}

/**
 * Reads what a `--json` call printed. Success is the bare document (an array
 * for lists, an object for `status`, `null` for `secret delete`); failure is
 * the `success: false` shape.
 */
export function parseCliJson<T>(stdout: string, stderr: string, exitCode: number | null): T {
  const parsed = tryJson(stdout.trim());
  // 0.2.5 prints the failure document on stderr, after any warnings such as
  // the plain-HTTP one, so the last line that parses is the one to read.
  const failure = isFailure(parsed)
    ? parsed
    : stderr
        .trim()
        .split(/\r?\n/)
        .reverse()
        .map((line) => tryJson(line.trim()))
        .find(isFailure);

  if (failure) {
    const entries = Object.entries(failure.error ?? {});
    const [cliCode, raw] = entries[0] ?? [undefined, firstLine(stderr) || "The command failed."];
    // The CLI puts its advice on a second line; toasts and tooltips read better with one.
    const message = String(raw).trim().replace(/\s*\n\s*/g, " ");
    const serverCode = message.match(/^([A-Z][A-Z0-9_]{2,}):\s/)?.[1];
    const clean = serverCode ? message.slice(serverCode.length + 1).trim() : message;
    throw new CliError(clean, cliCode, serverCode, exitCode);
  }
  if (exitCode !== 0 || parsed === undefined) {
    const message = firstLine(stderr) || firstLine(stdout) || `dopbase exited with code ${exitCode}.`;
    throw new CliError(message, undefined, message.match(/^([A-Z][A-Z0-9_]{2,}):\s/)?.[1], exitCode);
  }
  return parsed as T;
}

function tryJson(text: string): unknown {
  if (text === "null") return null;
  if (!text.startsWith("{") && !text.startsWith("[")) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isFailure(value: unknown): value is { success: false; error?: Record<string, unknown> } {
  return typeof value === "object" && value !== null && (value as { success?: unknown }).success === false;
}
