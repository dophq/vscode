import * as os from "node:os";
import * as vscode from "vscode";
import { busy } from "./progress";
import { runInTerminal } from "./cliTerminal";
import { asCliError, type Session } from "./session";

interface LogoutResult {
  removed?: "folder_token" | "encrypted_session" | string;
  folder?: string;
  server?: string;
}

/**
 * Sign-in runs `dopbase login` in a terminal, so the password, the pasted
 * token, browser approval, the server trust question and the "this
 * project only?" question all stay with the CLI. The extension never sees
 * a credential.
 */
export type SignInMethod = "login" | "browser" | "token";

export async function signIn(session: Session, method?: SignInMethod): Promise<void> {
  const cli = session.ready;
  if (!cli) {
    await vscode.commands.executeCommand("dopbase.installCli");
    return;
  }
  if (process.env.DOPBASE_TOKEN) {
    void vscode.window.showErrorMessage(
      "DOPBASE_TOKEN is set in the environment VS Code was started from, and it wins over any saved login. Unset it and restart VS Code to sign in here.",
    );
    return;
  }
  const folder = await session.chooseFolder("Sign in for which folder?");
  const view = folder && (await busy("Reading Dopbase status…", () => session.refresh(folder)));
  const server = view?.status?.server ?? "your Dopbase server";

  const methods: { method: SignInMethod; label: string; description: string; args: string[] }[] = [
    {
      method: "login",
      label: "$(key) Sign in",
      description: "email and password, or single sign-on",
      args: ["login"],
    },
    {
      method: "browser",
      label: "$(globe) Sign in with the browser",
      description: "approve in the Admin UI",
      args: ["login", "--browser-open"],
    },
    {
      method: "token",
      label: "$(lock) Use a personal token",
      description: "paste a dpp_ token into the terminal",
      args: ["login", "--token"],
    },
  ];
  const choice = method
    ? methods.find((m) => m.method === method)
    : await vscode.window.showQuickPick(methods, {
        title: `Sign in to ${server}`,
        placeHolder: "Runner tokens and AI agent tokens aren't accepted",
      });
  if (!choice) return;

  await runInTerminal(cli.path, "Dopbase sign-in", choice.args, folder?.uri ?? os.homedir());
  if (!folder) return;
  const after = await busy("Checking your sign-in…", () => session.refresh(folder));
  if (after.access.kind === "allowed") {
    const who = after.access.credential === "personal-token" ? "your personal token" : (after.status?.email ?? "your login");
    void vscode.window.showInformationMessage(`Signed in to ${after.status?.server} with ${who}.`);
  } else if (after.access.kind === "refused") {
    const kind = after.access.reason === "runner" ? "a runner token" : after.access.reason === "ai-agent" ? "an AI agent token" : "a token it can't check yet";
    const next = await vscode.window.showErrorMessage(
      `The CLI is now signed in with ${kind}. The extension only works with your login or your own personal token.`,
      "Sign out",
    );
    if (next) await signOut(session);
  }
}

/**
 * `dopbase logout`. In a folder with a token saved for that project, the
 * first logout removes only that token, and the server login stays; the
 * message says which one went.
 */
export async function signOut(session: Session): Promise<void> {
  const cli = session.ready;
  if (!cli) return;
  if (process.env.DOPBASE_TOKEN) {
    void vscode.window.showErrorMessage(
      "DOPBASE_TOKEN is set in the environment VS Code was started from. There's no saved login to remove; unset the variable and restart VS Code.",
    );
    return;
  }
  const folder = await session.chooseFolder("Sign out for which folder?");
  if (!folder) return;
  const view = session.view(folder) ?? (await busy("Reading Dopbase status…", () => session.refresh(folder)));
  if (view.access.kind === "signed-out") {
    void vscode.window.showInformationMessage(`You're not signed in to ${view.status?.server ?? "Dopbase"}.`);
    return;
  }
  session.forgetValues();
  let result: LogoutResult;
  try {
    result = await busy("Signing out…", () => cli.json<LogoutResult>(["logout"], { cwd: folder.uri.fsPath }));
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't sign out: ${asCliError(error).message}`);
    return;
  }
  const after = await busy("Refreshing Dopbase…", () => session.refresh(folder));
  const server = after.status?.server ?? view.status?.server;
  if (result.removed === "folder_token" && after.access.kind !== "signed-out") {
    const next = await vscode.window.showInformationMessage(
      `Removed the token saved for this project. You're still signed in to ${server} for other projects.`,
      "Sign out of the server too",
    );
    if (next) await signOut(session);
    return;
  }
  void vscode.window.showInformationMessage(`Signed out of ${server}.`);
}
