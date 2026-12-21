import * as vscode from "vscode";

/**
 * A spinner and a short title in the status bar while a CLI call that the
 * user started is running. Each call is a round trip to the server, which
 * on Dopbase Cloud can take most of a second. Not used for refreshes the
 * extension starts on its own; the status bar item spins for those.
 */
export function busy<T>(title: string, task: () => Thenable<T>): Thenable<T> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, task);
}
