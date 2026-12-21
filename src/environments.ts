import * as path from "node:path";
import * as vscode from "vscode";
import { busy } from "./progress";
import { runInTerminal } from "./cliTerminal";
import { compareKeys } from "./core/keys";
import { isNewName } from "./core/projectFile";
import { adminSecretsUrl } from "./core/urls";
import { offerGitignore } from "./dotenvImport";
import { chooseValue } from "./secrets";
import { envLabel, type EnvironmentRecord, type Session } from "./session";
import { confirmProtectedTarget, keysOf, resolveEnv, runWrite } from "./targets";

/** Makes an environment from the tree the one this window uses, like the picker does. */
export async function useEnvironment(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "use");
  if (!target) return;
  const fromCli = target.view.status?.environment;
  const same = target.environment === fromCli && Boolean(target.view.status?.project_file);
  await session.setPicked(target.folder, same ? undefined : target.environment);
}

/**
 * `dopbase env edit` in a terminal: every secret as .env text in the
 * user's terminal editor. The CLI validates the edit, shows which keys
 * change and asks before it saves, so nothing here holds the values.
 */
export async function editEnvironment(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "edit");
  const cli = session.ready;
  if (!target || !cli) return;
  if (!(await confirmProtectedTarget(target, "Edit its secrets"))) return;
  await runInTerminal(cli.path, `Dopbase · edit ${target.environment}`, ["env", "edit", target.environment], target.folder.uri);
  await session.afterWrite(target.folder, target.environment);
}

/**
 * Writes an environment's values to a file. The CLI does the writing, and
 * with a login it asks for the password first, so this always runs in a
 * terminal.
 */
export async function exportEnvironment(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "export");
  const cli = session.ready;
  if (!target || !cli) return;
  const go = await vscode.window.showWarningMessage(
    `Export ${target.environment} to a file?`,
    { modal: true, detail: "The file holds every value in plain text. Keep it out of git and delete it when you're done." },
    "Choose file",
  );
  if (go !== "Choose file") return;
  if (!(await confirmProtectedTarget(target, "Write its values to a file"))) return;
  const name = target.environment.split("/").pop() ?? "export";
  const uri = await vscode.window.showSaveDialog({
    title: `Export ${target.environment}`,
    defaultUri: vscode.Uri.joinPath(target.folder.uri, `.env.${name}`),
    saveLabel: "Export",
    filters: { "Dotenv": ["env", "*"], JSON: ["json"], YAML: ["yaml", "yml"], TOML: ["toml"] },
  });
  if (!uri) return;
  const exists = await vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false,
  );
  // The save dialog already asked before replacing a file.
  const exportArgs = ["export", target.environment, "--output", uri.fsPath, ...(exists ? ["--force"] : [])];
  const code = await runInTerminal(cli.path, `Dopbase · export ${target.environment}`, exportArgs, target.folder.uri);
  if (code !== 0) return;
  const inFolder = vscode.workspace.getWorkspaceFolder(uri);
  if (inFolder) await offerGitignore(inFolder, uri, `Exported ${target.environment} to ${path.basename(uri.fsPath)}.`);
  else void vscode.window.showInformationMessage(`Exported ${target.environment} to ${uri.fsPath}.`);
}

/** A copy of an environment, values included, under a new name in the same project. */
export async function cloneEnvironment(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "clone");
  if (!target) return;
  const [project, source] = splitRef(target);
  const taken = new Set((target.view.environments ?? []).filter((r) => r.projectName === project).map((r) => r.name));
  const name = await vscode.window.showInputBox({
    title: `Clone ${target.environment}`,
    prompt: `Name of the new environment in ${project}`,
    value: `${source}-copy`,
    validateInput: (value) => {
      if (!isNewName(value)) return "Use letters, digits, -, _ and ., starting with a letter or digit.";
      if (taken.has(value)) return `${project} already has ${value}.`;
      return undefined;
    },
  });
  if (!name) return;
  if (!(await confirmProtectedTarget(target, "Copy its values into a new environment"))) return;
  const done = await runWrite(session, target.folder, {
    args: ["env", "clone", target.environment, name],
    confirms: true,
    terminalName: `Dopbase · clone ${target.environment}`,
    failure: `Couldn't clone ${target.environment}`,
    progress: `Cloning ${target.environment}…`,
  });
  if (!done.ok) return;
  // A full refresh: "Use it here" needs the new environment's record.
  await busy("Refreshing Dopbase…", () => session.refresh(target.folder));
  const created = `${project}/${name}`;
  const choice = await vscode.window.showInformationMessage(`Created ${created} with the secrets of ${target.environment}.`, "Use it here");
  if (choice === "Use it here") await useEnvironment(session, { folder: target.folder.uri.toString(), environment: created });
}

/**
 * Key names in two environments side by side: which ones the other one is
 * missing, which is how "works in staging, crashes in production" usually
 * starts. Names only; values are never compared.
 */
export async function compareEnvironments(session: Session, args: unknown): Promise<void> {
  const base = await resolveEnv(session, args, "compare");
  if (!base) return;
  const others = (base.view.environments ?? []).filter((r) => envLabel(r) !== base.environment && r.id !== base.environment);
  if (!others.length) {
    void vscode.window.showInformationMessage("There's no other environment you can reach to compare with.");
    return;
  }
  const [project] = splitRef(base);
  const sorted = [...others].sort((a, b) => rank(a, project) - rank(b, project) || envLabel(a).localeCompare(envLabel(b)));
  const pick = await vscode.window.showQuickPick(
    sorted.map((record) => ({
      label: `${record.protected ? "$(lock)" : "$(key)"} ${envLabel(record)}`,
      description: `${record.secretCount} secret${record.secretCount === 1 ? "" : "s"}`,
      record,
    })),
    { title: `Compare ${base.environment} with…` },
  );
  if (!pick) return;
  const other = { folder: base.folder, view: base.view, environment: envLabel(pick.record), record: pick.record };
  const [baseKeys, otherKeys] = await Promise.all([keysOf(session, base), keysOf(session, other)]);
  if (!baseKeys || !otherKeys) return;
  const result = compareKeys(
    baseKeys.map((m) => m.key),
    otherKeys.map((m) => m.key),
  );
  if (!result.onlyInBase.length && !result.onlyInOther.length) {
    void vscode.window.showInformationMessage(`${base.environment} and ${other.environment} have the same ${result.inBoth.length} keys.`);
    return;
  }

  type Item = vscode.QuickPickItem & { key?: string; missingIn?: typeof base };
  const items: Item[] = [];
  const section = (keys: string[], missingIn: typeof base, from: string) => {
    if (!keys.length) return;
    items.push({ label: `Missing in ${missingIn.environment} (${keys.length})`, kind: vscode.QuickPickItemKind.Separator });
    for (const key of keys) items.push({ label: `$(warning) ${key}`, description: `only in ${from}`, key, missingIn });
  };
  section(result.onlyInBase, other, base.environment);
  section(result.onlyInOther, base, other.environment);
  items.push({ label: `In both (${result.inBoth.length})`, kind: vscode.QuickPickItemKind.Separator });
  for (const key of result.inBoth) items.push({ label: `$(check) ${key}` });

  const choice = await vscode.window.showQuickPick(items, {
    title: `${base.environment} ↔ ${other.environment}`,
    placeHolder: "Select a missing key to add it. Names only, values aren't compared",
  });
  if (!choice?.key || !choice.missingIn) return;
  await chooseValue(session, { ...choice.missingIn, key: choice.key });
}

function rank(record: EnvironmentRecord, project: string): number {
  return record.projectName === project ? 0 : 1;
}

/** Opens the environment's secrets page in the server's admin UI. */
export async function openAdmin(session: Session, args: unknown): Promise<void> {
  const target = await resolveEnv(session, args, "open");
  const server = target?.view.status?.server;
  if (!target || !server) return;
  const [project, name] = splitRef(target);
  const url = adminSecretsUrl(server, project, name);
  if (!url) {
    void vscode.window.showErrorMessage(`Can't open the admin UI for ${server}.`);
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(url));
}

/** Project and environment name, from the listed record when there is one. */
function splitRef(target: { environment: string; record?: EnvironmentRecord; view: { status?: { project: string | null } } }): [string, string] {
  if (target.record) return [target.record.projectName, target.record.name];
  const [first, second] = target.environment.split("/");
  return second ? [first, second] : [target.view.status?.project ?? "", first];
}
