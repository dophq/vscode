import * as vscode from "vscode";
import { isReleaseUrl } from "./core/urls";
import { asCliError, type Session } from "./session";

const CHECKED_KEY = "dopbase.updateCheckedAt";
const ANNOUNCED_KEY = "dopbase.updateAnnounced";
const DAY_MS = 24 * 3600 * 1000;

/** What `dopbase --json update` prints. */
interface UpdateInfo {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_url: string;
}

/**
 * Says when a newer dopbase CLI is out: at most one check a day, and each
 * version announced once. `dopbase update` only checks GitHub; installing
 * goes through the same installers as a first install.
 */
export async function checkForUpdates(session: Session, context: vscode.ExtensionContext, manual: boolean): Promise<void> {
  const cli = session.ready;
  if (!cli) {
    if (manual) void vscode.commands.executeCommand("dopbase.installCli");
    return;
  }
  if (!manual) {
    if (!vscode.workspace.getConfiguration("dopbase").get<boolean>("checkForUpdates", true)) return;
    const last = context.globalState.get<number>(CHECKED_KEY, 0);
    if (Date.now() - last < DAY_MS) return;
  }
  const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  let info: UpdateInfo;
  try {
    info = await cli.json<UpdateInfo>(["update"], { cwd, timeoutMs: 15_000 });
  } catch (error) {
    if (manual) void vscode.window.showErrorMessage(`Couldn't check for a newer dopbase: ${asCliError(error).message}`);
    return;
  }
  await context.globalState.update(CHECKED_KEY, Date.now());
  if (!info.update_available) {
    if (manual) void vscode.window.showInformationMessage(`dopbase ${info.current_version} is the latest version.`);
    return;
  }
  if (!manual && context.globalState.get<string>(ANNOUNCED_KEY) === info.latest_version) return;
  await context.globalState.update(ANNOUNCED_KEY, info.latest_version);
  const actions = ["Update", ...(isReleaseUrl(info.release_url) ? ["What's new"] : [])];
  const choice = await vscode.window.showInformationMessage(
    `dopbase ${info.latest_version} is out. You have ${info.current_version}.`,
    ...actions,
  );
  if (choice === "Update") await vscode.commands.executeCommand("dopbase.installCli");
  if (choice === "What's new") await vscode.env.openExternal(vscode.Uri.parse(info.release_url));
}
