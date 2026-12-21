import * as vscode from "vscode";

/** After this long, the status bar adds that the server is slow, so a long wait doesn't read as a hang. */
const SLOW_MS = 10_000;

/**
 * A spinner and a short title in the status bar while a CLI call that the
 * user started is running. Each call is a round trip to the server, which
 * on Dopbase Cloud can take most of a second. Not used for refreshes the
 * extension starts on its own; the status bar item spins for those.
 */
export function busy<T>(title: string, task: () => Thenable<T>): Thenable<T> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, async (progress) => {
    const slow = setTimeout(() => progress.report({ message: "the server is slow to answer" }), SLOW_MS);
    try {
      return await task();
    } finally {
      clearTimeout(slow);
    }
  });
}

/** A time of day for the UI, such as "10:42". */
export function clock(at: number, seconds = false): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });
}
