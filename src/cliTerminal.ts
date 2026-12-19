import * as vscode from "vscode";

/**
 * Runs one dopbase command in a terminal and resolves with its exit code
 * when the terminal closes. Used for everything that needs a person at a
 * keyboard: passwords, tokens, browser approval and the server trust
 * question all stay between the CLI and the user.
 */
export function runInTerminal(
  cliPath: string,
  name: string,
  args: string[],
  cwd: vscode.Uri | string,
): Promise<number | undefined> {
  const terminal = vscode.window.createTerminal({
    name,
    shellPath: cliPath,
    shellArgs: args,
    cwd,
    iconPath: new vscode.ThemeIcon("key"),
  });
  terminal.show();
  return new Promise((resolve) => {
    const listener = vscode.window.onDidCloseTerminal((closed) => {
      if (closed !== terminal) return;
      listener.dispose();
      resolve(closed.exitStatus?.code);
    });
  });
}

/**
 * Runs one dopbase command in a terminal that stays open after it ends, for
 * output the user has to read, like a revealed value. VS Code closes a
 * terminal as soon as its process exits with code 0, so the command runs
 * under a shell that waits for Enter. The arguments go to the shell as
 * separate words, never into the script text. On Windows they pass through
 * cmd.exe, so callers only send validated names.
 */
export function runAndHold(cliPath: string, name: string, args: string[], cwd: vscode.Uri | string): void {
  const hold = "Press Enter to close this terminal.";
  const options: vscode.TerminalOptions =
    process.platform === "win32"
      ? { shellPath: "cmd.exe", shellArgs: `/d /c ""${cliPath}" ${args.join(" ")} & echo. & echo ${hold} & pause >nul"` }
      : { shellPath: "/bin/sh", shellArgs: ["-c", `"$@"; printf '\\n%s' '${hold}'; read _`, "sh", cliPath, ...args] };
  const terminal = vscode.window.createTerminal({ name, cwd, iconPath: new vscode.ThemeIcon("key"), ...options });
  terminal.show();
}
