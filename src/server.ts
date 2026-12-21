import * as os from "node:os";
import * as vscode from "vscode";
import { busy } from "./progress";
import { signIn } from "./auth";
import { runInTerminal } from "./cliTerminal";
import { asCliError, type Session } from "./session";

const RECENT_KEY = "dopbase.recentServers";

/**
 * Switches the server the CLI saves, with `dopbase connect`. It's the
 * CLI's own switch, so every terminal and command agrees, and each server
 * keeps its own login. Two things override the saved server, and the
 * command says so instead of switching silently: DOPBASE_SERVER in VS
 * Code's environment, and a project file that names a server. The CLI
 * itself refuses to leave a local server that is running from its data
 * folder; that message is shown as it comes.
 */
export async function switchServer(session: Session, context: vscode.ExtensionContext): Promise<void> {
  const cli = session.ready;
  if (!cli) {
    await vscode.commands.executeCommand("dopbase.installCli");
    return;
  }
  if (process.env.DOPBASE_SERVER) {
    void vscode.window.showErrorMessage(
      `DOPBASE_SERVER is set to ${process.env.DOPBASE_SERVER} in the environment VS Code was started from, and it wins over the saved server. Unset it and restart VS Code to switch here.`,
    );
    return;
  }

  const folder = session.activeFolder();
  const view = folder && (session.view(folder) ?? (await busy("Reading Dopbase status…", () => session.refresh(folder))));
  const current = view?.status?.server;
  const saved = view?.status?.global_server ?? current;
  const recent = context.globalState.get<string[]>(RECENT_KEY, []);

  type Item = vscode.QuickPickItem & { url?: string; enter?: boolean };
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const url of [saved, ...recent]) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    items.push({ label: url, url, description: url === saved ? "saved now" : undefined });
  }
  items.push(
    { label: "local", url: "local", description: "this machine's own server" },
    { label: "$(edit) Enter a server address…", enter: true },
  );

  const picked = await vscode.window.showQuickPick(items, {
    title: "Switch Dopbase server",
    placeHolder: current ? `This folder uses ${current}` : "Pick a server",
  });
  if (!picked) return;
  let url = picked.url;
  if (picked.enter) {
    url = await vscode.window.showInputBox({
      title: "Dopbase server address",
      prompt: "Use https:// for any server that isn't on this machine.",
      placeHolder: "https://dopbase.example.com",
      validateInput: (value) =>
        /^(https?:\/\/)?[^\s/]+(:\d+)?\/?$/.test(value.trim()) ? undefined : "Enter an address such as https://dopbase.example.com",
    });
    url = url?.trim();
  }
  if (!url || url === saved) return;

  if (view?.status?.server_source === "project") {
    const go = await vscode.window.showWarningMessage(
      `This folder's project file sets the server to ${current}.`,
      { modal: true, detail: "Switching changes the saved server for other folders and terminals, but this folder keeps using the one in its project file." },
      "Switch anyway",
    );
    if (go !== "Switch anyway") return;
  }

  // The CLI's own plain-HTTP warning goes to stderr, which a successful
  // --json call never shows, so ask here for anything off this machine.
  if (isRemotePlainHttp(url)) {
    const go = await vscode.window.showWarningMessage(
      `${url} uses plain HTTP.`,
      { modal: true, detail: "Your password, token and secrets would cross the network unencrypted. Use https:// for a server that isn't on this machine." },
      "Switch anyway",
    );
    if (go !== "Switch anyway") return;
  }

  try {
    // Run outside the workspace so a project file can't change which
    // server `connect` starts from.
    await busy(`Switching to ${url}…`, () => cli.json(["connect", url, "--yes"], { cwd: os.homedir(), timeoutMs: 30_000 }));
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't switch to ${url}: ${asCliError(error).message}`);
    return;
  }

  // Keep the server being left too, so switching back is one pick away.
  const remembered = [url, saved, ...recent].filter((r): r is string => Boolean(r));
  await context.globalState.update(RECENT_KEY, [...new Set(remembered)].slice(0, 8));
  session.forgetValues();
  await busy("Refreshing Dopbase…", () => session.refreshAll());
  const after = folder && session.view(folder);
  if (after?.access.kind === "signed-out") {
    const next = await vscode.window.showInformationMessage(`Switched to ${after.status?.server ?? url}. Sign in to use it.`, "Sign in");
    if (next) await signIn(session);
  } else {
    void vscode.window.showInformationMessage(`Switched to ${after?.status?.global_server ?? after?.status?.server ?? url}.`);
  }
}

/**
 * Runs `dopbase env list` in a terminal for a folder whose project file
 * names a server the CLI hasn't been told to trust, so the CLI can ask.
 */
export async function confirmServer(session: Session): Promise<void> {
  const cli = session.ready;
  const folder = await session.chooseFolder("Confirm the server for which folder?");
  if (!cli || !folder) return;
  await runInTerminal(cli.path, "Dopbase · confirm server", ["env", "list"], folder.uri);
  await busy("Refreshing Dopbase…", () => session.refresh(folder));
}

function isRemotePlainHttp(url: string): boolean {
  const match = /^http:\/\/([^/:]+|\[[^\]]+\])/i.exec(url);
  if (!match) return false;
  const host = match[1].toLowerCase();
  return !(host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host.startsWith("127."));
}
