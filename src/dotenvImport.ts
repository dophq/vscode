import * as path from "node:path";
import * as vscode from "vscode";
import { busy } from "./progress";
import { gitignoreLists, isImportCandidate } from "./core/dotenv";
import { findEnvRefs } from "./core/envRefs";
import { envLabel, usesDopbase, type Session } from "./session";
import { setupProject } from "./setup";
import { confirmProtectedTarget, resolveEnv, runWrite, type EnvTarget } from "./targets";

const ASKED_KEY = "dopbase.dotenvAsked";
const EXCLUDE = "{**/node_modules/**,**/.git/**,**/vendor/**,**/dist/**,**/build/**,**/.venv/**,**/venv/**}";

/** What `dopbase --json import` prints, with or without `--dry-run`. Key names only. */
interface ImportResult {
  addedKeys: string[];
  updatedKeys: string[];
  deletedKeys: string[];
  unchangedKeys: string[];
}

/**
 * Notices `.env` files in signed-in folders and offers to move them into
 * Dopbase, once per file per workspace. The file's text is read only to
 * count its keys; the values go from the file to the CLI.
 */
export class DotenvSuggestions implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[] = [];
  private asking = false;

  constructor(
    private readonly session: Session,
    private readonly context: vscode.ExtensionContext,
  ) {
    const watcher = vscode.workspace.createFileSystemWatcher("**/.env*", false, true, true);
    this.subscriptions.push(
      watcher,
      watcher.onDidCreate((uri) => void this.consider([uri])),
      session.onDidChange(() => void this.scan()),
    );
  }

  private scanned = false;

  private async scan(): Promise<void> {
    if (this.scanned || !this.enabled()) return;
    const signedIn = (vscode.workspace.workspaceFolders ?? []).some((f) => this.session.view(f)?.access.kind === "allowed");
    if (!signedIn) return;
    this.scanned = true;
    const found = await vscode.workspace.findFiles("**/.env*", EXCLUDE, 50);
    await this.consider(found);
  }

  private enabled(): boolean {
    return vscode.workspace.getConfiguration("dopbase").get<boolean>("dotenv.suggestImport", true);
  }

  private async consider(uris: vscode.Uri[]): Promise<void> {
    if (this.asking || !this.enabled()) return;
    const asked = new Set(this.context.workspaceState.get<string[]>(ASKED_KEY, []));
    const uri = uris.find((u) => isImportCandidate(u.fsPath) && !asked.has(u.toString()));
    if (!uri) return;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const view = folder && this.session.view(folder);
    if (!folder || view?.access.kind !== "allowed") return;
    const count = await countKeys(uri);
    if (!count) return;

    this.asking = true;
    try {
      const where = usesDopbase(view) && view.environment ? ` into ${view.environment}` : "";
      const choice = await vscode.window.showInformationMessage(
        `${relative(folder, uri)} has ${count} variable${count === 1 ? "" : "s"} in plain text. Import ${count === 1 ? "it" : "them"}${where} and stop using the file?`,
        "Import to Dopbase",
        "Not now",
        "Don't ask for this file",
      );
      if (choice === "Not now" || choice === undefined) return;
      await this.context.workspaceState.update(ASKED_KEY, [...asked, uri.toString()]);
      if (choice === "Import to Dopbase") await importDotenv(this.session, uri);
    } finally {
      this.asking = false;
    }
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
  }
}

/**
 * "Import a .env file": from the explorer, the palette or the suggestion.
 * A folder without an environment goes through the setup wizard, which
 * creates one from the file.
 */
export async function importDotenv(session: Session, uri?: vscode.Uri): Promise<void> {
  const file = uri instanceof vscode.Uri ? uri : await chooseFile();
  if (!file) return;
  const folder = vscode.workspace.getWorkspaceFolder(file);
  if (!folder) {
    void vscode.window.showWarningMessage("Open the folder that holds this file first.");
    return;
  }
  const view = await busy("Reading Dopbase status…", () => session.current(folder));
  if (view.access.kind === "allowed" && !view.environment) {
    await setupProject(session, { folder, from: file });
    return;
  }
  const current = await resolveEnv(session, { folder: folder.uri.toString(), environment: view.environment ?? "" }, "import into");
  if (!current) return;
  const target = await chooseTarget(current);
  if (target) await importInto(session, target, file);
}

async function chooseFile(): Promise<vscode.Uri | undefined> {
  const found = (await vscode.workspace.findFiles("**/.env*", EXCLUDE, 50)).filter((u) => isImportCandidate(u.fsPath));
  const browse = { label: "$(folder-opened) Choose another file…", uri: undefined as vscode.Uri | undefined };
  const picks = found.map((u) => {
    const folder = vscode.workspace.getWorkspaceFolder(u);
    return { label: folder ? relative(folder, u) : u.fsPath, description: folder?.name, uri: u as vscode.Uri | undefined };
  });
  const choice = await vscode.window.showQuickPick([...picks, browse], { title: "Import which file into Dopbase?" });
  if (!choice) return undefined;
  if (choice.uri) return choice.uri;
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: "Import",
    filters: { "Secret files": ["env", "json", "yaml", "yml", "toml", "*"] },
  });
  return picked?.[0];
}

async function chooseTarget(current: EnvTarget): Promise<EnvTarget | undefined> {
  const records = current.view.environments ?? [];
  if (records.length <= 1) return current;
  const picks = records.map((record) => ({
    label: `${record.protected ? "$(lock)" : "$(key)"} ${envLabel(record)}`,
    description: envLabel(record) === current.environment ? "this window's environment" : undefined,
    record,
  }));
  picks.sort((a, b) => (a.description ? -1 : b.description ? 1 : 0));
  const choice = await vscode.window.showQuickPick(picks, { title: "Import into which environment?" });
  return choice && { ...current, environment: envLabel(choice.record), record: choice.record };
}

/**
 * A dry run first, so the user sees which keys are added and which change
 * before anything is saved. Keys the file leaves out stay as they are.
 */
export async function importInto(session: Session, target: EnvTarget, file: vscode.Uri): Promise<boolean> {
  const cli = session.ready;
  if (!cli) return false;
  const { folder, environment } = target;
  let preview: ImportResult;
  try {
    preview = await busy(`Reading ${path.basename(file.fsPath)}…`, () =>
      cli.json<ImportResult>(["import", environment, file.fsPath, "--dry-run"], { cwd: folder.uri.fsPath }),
    );
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't read ${path.basename(file.fsPath)}: ${(error as Error).message}`);
    return false;
  }
  const name = path.basename(file.fsPath);
  if (!preview.addedKeys.length && !preview.updatedKeys.length) {
    void vscode.window.showInformationMessage(`${environment} already has every value in ${name}.`);
    await offerCleanup(folder, file, `Nothing to import: ${environment} already matches ${name}.`);
    return true;
  }
  const lines = [
    preview.addedKeys.length ? `Adds: ${preview.addedKeys.join(", ")}` : "",
    preview.updatedKeys.length ? `Changes: ${preview.updatedKeys.join(", ")}` : "",
    preview.unchangedKeys.length ? `Already the same: ${preview.unchangedKeys.length}` : "",
    "Keys the file doesn't have stay as they are.",
  ];
  const go = await vscode.window.showWarningMessage(
    `Import ${name} into ${environment}?`,
    { modal: true, detail: lines.filter(Boolean).join("\n") },
    "Import",
  );
  if (go !== "Import") return false;
  if (!(await confirmProtectedTarget(target, `Import ${name}`))) return false;
  const done = await runWrite<ImportResult>(session, folder, {
    args: ["import", environment, file.fsPath],
    confirms: true,
    terminalName: `Dopbase · import ${name}`,
    failure: `Couldn't import ${name}`,
    progress: `Importing ${name}…`,
    environment,
  });
  if (!done.ok) return false;
  await session.afterWrite(folder, environment);
  const count = preview.addedKeys.length + preview.updatedKeys.length;
  await offerCleanup(folder, file, `Imported ${count} key${count === 1 ? "" : "s"} into ${environment}. ${name} still holds the values in plain text.`);
  return true;
}

/** After an import the file is a copy of the secrets on disk; offer to get rid of it. */
async function offerCleanup(folder: vscode.WorkspaceFolder, file: vscode.Uri, message: string): Promise<void> {
  const listed = await isListed(folder, file);
  const actions = ["Move to trash", ...(listed ? [] : ["Add to .gitignore"]), "Keep it"];
  const choice = await vscode.window.showInformationMessage(message, ...actions);
  if (choice === "Move to trash") await vscode.workspace.fs.delete(file, { useTrash: true });
  if (choice === "Add to .gitignore") await addToGitignore(folder, file);
}

/** After an export: the new file holds values, so offer to keep it out of git. */
export async function offerGitignore(folder: vscode.WorkspaceFolder, file: vscode.Uri, message: string): Promise<void> {
  if (await isListed(folder, file)) {
    void vscode.window.showInformationMessage(`${message} .gitignore already lists it.`);
    return;
  }
  const choice = await vscode.window.showInformationMessage(`${message} It isn't in .gitignore yet.`, "Add to .gitignore");
  if (choice) await addToGitignore(folder, file);
}

async function isListed(folder: vscode.WorkspaceFolder, file: vscode.Uri): Promise<boolean> {
  return gitignoreLists(await readGitignore(folder), relative(folder, file));
}

async function readGitignore(folder: vscode.WorkspaceFolder): Promise<string> {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, ".gitignore")));
  } catch {
    return "";
  }
}

async function addToGitignore(folder: vscode.WorkspaceFolder, file: vscode.Uri): Promise<void> {
  const current = await readGitignore(folder);
  const line = `/${relative(folder, file)}`;
  const text = `${current}${current && !current.endsWith("\n") ? "\n" : ""}${line}\n`;
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder.uri, ".gitignore"), new TextEncoder().encode(text));
  vscode.window.setStatusBarMessage(`Added ${line} to .gitignore`, 3000);
}

async function countKeys(uri: vscode.Uri): Promise<number> {
  try {
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    return findEnvRefs(text, true).length;
  } catch {
    return 0;
  }
}

function relative(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string {
  return path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join("/");
}
