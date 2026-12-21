/**
 * How a call failed to reach the server, read from the CLI's wording
 * (0.2.5 has no codes for these):
 * - unreachable: "Could not connect to Dopbase at …". Nothing was sent.
 * - no-response: "The request … failed before a response was received", or
 *   a 502 from a proxy. The request may have reached the server.
 * - timeout: "… did not respond within 30 seconds", a 504, or the extension
 *   stopped the call. The request may have reached the server.
 * - unavailable: a 503. The server or its proxy turned the request away.
 */
export type ConnectionFailure = "unreachable" | "no-response" | "timeout" | "unavailable";

export function connectionFailure(message: string, killed: boolean): ConnectionFailure | undefined {
  if (killed || /did not respond within|server returned 504\b/i.test(message)) return "timeout";
  if (/could not connect to dopbase/i.test(message)) return "unreachable";
  if (/failed before a response was received|server returned 502\b/i.test(message)) return "no-response";
  if (/server returned 503\b/i.test(message)) return "unavailable";
  return undefined;
}

/** Whether a write that failed this way may still have changed something on the server. */
export function mayHaveApplied(failure: ConnectionFailure): boolean {
  return failure === "no-response" || failure === "timeout";
}

const READS = new Set(["status", "access", "update", "env list", "project list", "project show", "secret list", "secret get", "secret history"]);

/**
 * Commands that change nothing, so running one twice is harmless. Only
 * these are tried again after a failed connection; a write never is,
 * because the first try may have gone through.
 */
export function isRead(args: readonly string[]): boolean {
  const [command, sub] = args;
  if (command === "import") return args.includes("--dry-run");
  return READS.has(command ?? "") || READS.has(`${command} ${sub}`);
}

/**
 * A read that failed fast (a reset, a 5xx, a refused connection) is tried
 * once more, which gets past a dropped connection or a server restart. One
 * that timed out isn't: it already waited the CLI's 30 seconds.
 */
export function retriesRead(failure: ConnectionFailure | undefined): boolean {
  return failure !== undefined && failure !== "timeout";
}

/** Seconds before the next reconnect attempt: 5, 10, 20, 40, then every 60. */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempt), 60_000);
}

/**
 * For a file event: whether a load that started after the file changed has
 * already read it. A deleted file has no time and always counts as new.
 */
export function alreadyRead(loadStartedAt: number | undefined, changedAt: number | undefined): boolean {
  return changedAt !== undefined && loadStartedAt !== undefined && loadStartedAt > changedAt;
}

export interface Listed<T> {
  /** What the list belongs to: the server and credential, plus the environment for key lists. */
  identity: string;
  value?: T;
  /** When `value` was read from the server. */
  at?: number;
}

/**
 * What a load shows for one list. A fresh read wins. When the read
 * couldn't reach the server, the previous list stays, with the time it
 * was read, but only if it belongs to the same server, credential and
 * environment: names from another account or environment would be wrong.
 */
export function lastGood<T>(
  fresh: T | undefined,
  failure: ConnectionFailure | undefined,
  previous: Listed<T> | undefined,
  identity: string,
  now: number,
): { value?: T; at?: number; stale: boolean } {
  if (fresh !== undefined) return { value: fresh, at: now, stale: false };
  if (failure && previous?.identity === identity && previous.value !== undefined) {
    return { value: previous.value, at: previous.at, stale: true };
  }
  return { stale: false };
}

/**
 * The message for a change that failed. When the request may have reached
 * the server, it says so, because trying again blindly could make the
 * change twice. Only a change that surely didn't go through offers a retry.
 */
export function writeFailure(failure: string, message: string, kind: ConnectionFailure | undefined): { text: string; retry: boolean } {
  if (kind && mayHaveApplied(kind)) {
    return { text: `${failure}. ${message} The server may have made the change anyway, so check before you try again.`, retry: false };
  }
  return { text: `${failure}: ${message}`, retry: kind !== undefined };
}
