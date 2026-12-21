import * as path from "node:path";
import * as vscode from "vscode";
import { writeFailure } from "./core/connection";
import { busy } from "./progress";
import { isImportCandidate } from "./core/dotenv";
import { isNewName, projectFileText, suggestName } from "./core/projectFile";
import { importInto } from "./dotenvImport";
import { asCliError, envLabel, type EnvironmentRecord, type Session } from "./session";
import { ensureUsable } from "./terminals";
import type { EnvTarget } from "./targets";

interface SetupOptions {
  folder?: vscode.WorkspaceFolder;
  /** A `.env` file to import into the new environment. */
  from?: vscode.Uri;
}

/** What `dopbase --json init` prints. */
interface InitResult {
  environmentId: string;
  projectFile: string;
  secretCount: number;
}

/**
 * "Set up this folder": picks or creates a project and environment and
 * writes `dopbase.json`, so the folder uses Dopbase for everyone who clones
 * it. A new project started from a file goes through `dopbase init`, which
 * writes the file itself. `init` requires `--from` (CLI 0.2.5 prints its
 * help and exits 2 without it), so an empty project and an existing one get
 * the same file written by the extension.
 */
export async function setupProject(session: Session, options: SetupOptions = {}): Promise<void> {
  if (!session.ready) {
    void vscode.commands.executeCommand("dopbase.installCli");
    return;
  }
  const folder = options.folder ?? (await session.chooseFolder("Set up which folder?"));
  if (!folder) return;
  const view = await busy("Reading Dopbase status…", () => session.current(folder));
  if (view.access.kind !== "allowed") {
    await ensureUsable(view, "set up this folder");
    return;
  }
  if (view.status?.project_file) {
    const choice = await vscode.window.showInformationMessage(
      `${folder.name} already has ${path.basename(view.status.project_file)} (${view.status.project ?? "no project"}).`,
      "Open it",
      "Pick environment",
    );
    if (choice === "Open it") await vscode.window.showTextDocument(vscode.Uri.file(view.status.project_file));
    if (choice === "Pick environment") await vscode.commands.executeCommand("dopbase.pickEnvironment");
    return;
  }

  const projects = await busy("Listing your projects…", () => listProjects(session, folder));
  if (!projects) return;
  type ProjectPick = vscode.QuickPickItem & { project?: string };
  const picks: ProjectPick[] = [
    { label: "$(add) New project", detail: "Creates the project and its first environment" },
    ...(projects.length ? [{ label: "Your projects", kind: vscode.QuickPickItemKind.Separator }] : []),
    ...projects.map((name) => ({ label: `$(repo) ${name}`, project: name })),
  ];
  const projectPick = await vscode.window.showQuickPick(picks, { title: `Set up ${folder.name} · project`, ignoreFocusOut: true });
  if (!projectPick) return;

  if (!projectPick.project) {
    await newProject(session, folder, projects, options.from);
    return;
  }
  const environment = await chooseEnvironment(session, folder, projectPick.project, view.environments ?? []);
  if (!environment) return;
  const fileUri = vscode.Uri.joinPath(folder.uri, "dopbase.json");
  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(projectFileText(view.status!.server, environment.projectName, environment.name)));
  const updated = await busy("Refreshing Dopbase…", () => session.refresh(folder));
  if (options.from) {
    const target: EnvTarget = { folder, view: updated, environment: envLabel(environment), record: environment };
    await importInto(session, target, options.from);
  }
  await announce(fileUri, envLabel(environment));
}

async function listProjects(session: Session, folder: vscode.WorkspaceFolder): Promise<string[] | undefined> {
  try {
    const projects = await session.ready!.json<Array<{ name: string }>>(["project", "list"], { cwd: folder.uri.fsPath });
    return projects.map((p) => p.name).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    void vscode.window.showErrorMessage(`Couldn't list projects: ${asCliError(error).message}`);
    return undefined;
  }
}

async function newProject(session: Session, folder: vscode.WorkspaceFolder, projects: string[], from?: vscode.Uri): Promise<void> {
  const nameRule = (value: string) => (isNewName(value) ? undefined : "Use letters, digits, -, _ and ., starting with a letter or digit.");
  const taken = new Set(projects);
  const project = await vscode.window.showInputBox({
    title: `Set up ${folder.name} · new project`,
    prompt: "Project name",
    value: suggestName(folder.name),
    validateInput: (value) => nameRule(value) ?? (taken.has(value) ? `You already have a project named ${value}. Pick it from the list instead.` : undefined),
    ignoreFocusOut: true,
  });
  if (!project) return;
  const environment = await vscode.window.showInputBox({
    title: `Set up ${folder.name} · first environment`,
    prompt: `First environment in ${project}`,
    value: "development",
    validateInput: nameRule,
    ignoreFocusOut: true,
  });
  if (!environment) return;
  const source = from ?? (await chooseSource(folder));
  if (source === null) return;
  if (!source) {
    await createEmpty(session, folder, project, environment);
    return;
  }

  const args = ["init", `${project}/${environment}`, "--from", source.fsPath];
  let result: InitResult;
  try {
    result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Creating ${project}/${environment}…` },
      () => session.ready!.json<InitResult>(args, { cwd: folder.uri.fsPath }),
    );
  } catch (error) {
    void vscode.window.showErrorMessage(createFailure(`${project}/${environment}`, error));
    return;
  }
  // init wrote dopbase.json, so the whole view changes.
  await busy("Refreshing Dopbase…", () => session.refresh(folder));
  const name = path.basename(source.fsPath);
  const choice = await vscode.window.showInformationMessage(
    `Imported ${result.secretCount} key${result.secretCount === 1 ? "" : "s"} from ${name}. It still holds the values in plain text.`,
    "Move to trash",
    "Keep it",
  );
  if (choice === "Move to trash") await vscode.workspace.fs.delete(source, { useTrash: true });
  await announce(vscode.Uri.file(result.projectFile), `${project}/${environment}`);
}

async function createEmpty(session: Session, folder: vscode.WorkspaceFolder, project: string, environment: string): Promise<void> {
  const cli = session.ready!;
  const cwd = folder.uri.fsPath;
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Creating ${project}/${environment}…` },
      async () => {
        await cli.json(["project", "create", project], { cwd });
        await cli.json(["env", "create", `${project}/${environment}`], { cwd });
      },
    );
  } catch (error) {
    void vscode.window.showErrorMessage(createFailure(`${project}/${environment}`, error));
    return;
  }
  const server = session.view(folder)?.status?.server ?? (await busy("Reading Dopbase status…", () => session.refresh(folder))).status?.server;
  if (!server) {
    void vscode.window.showErrorMessage(`Created ${project}/${environment}, but couldn't read the server to write dopbase.json. Run Set up this folder again and pick the project.`);
    return;
  }
  const fileUri = vscode.Uri.joinPath(folder.uri, "dopbase.json");
  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(projectFileText(server, project, environment)));
  await busy("Refreshing Dopbase…", () => session.refresh(folder));
  await announce(fileUri, `${project}/${environment}`);
}

/** A `.env` file to start from, or none. `null` when the user backed out. */
async function chooseSource(folder: vscode.WorkspaceFolder): Promise<vscode.Uri | undefined | null> {
  const found = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, "**/.env*"), "**/node_modules/**", 20)).filter((u) =>
    isImportCandidate(u.fsPath),
  );
  if (!found.length) return undefined;
  const picks = [
    ...found.map((uri) => ({
      label: `$(file) Import ${path.relative(folder.uri.fsPath, uri.fsPath)}`,
      detail: "Its keys become the environment's first secrets",
      uri: uri as vscode.Uri | undefined,
    })),
    { label: "$(circle-large-outline) Start empty", detail: "Add secrets later", uri: undefined },
  ];
  const choice = await vscode.window.showQuickPick(picks, { title: "Start from a .env file?", ignoreFocusOut: true });
  return choice ? choice.uri : null;
}

async function chooseEnvironment(
  session: Session,
  folder: vscode.WorkspaceFolder,
  project: string,
  records: EnvironmentRecord[],
): Promise<EnvironmentRecord | undefined> {
  const existing = records.filter((r) => r.projectName === project);
  type Pick = vscode.QuickPickItem & { record?: EnvironmentRecord };
  const picks: Pick[] = [
    { label: "$(add) New environment" },
    ...existing.map((record) => ({
      label: `${record.protected ? "$(lock)" : "$(key)"} ${record.name}`,
      description: `${record.secretCount} secret${record.secretCount === 1 ? "" : "s"}${record.protected ? " · protected" : ""}`,
      record,
    })),
  ];
  const choice = await vscode.window.showQuickPick(picks, { title: `Set up ${folder.name} · environment in ${project}`, ignoreFocusOut: true });
  if (!choice) return undefined;
  if (choice.record) return choice.record;
  const taken = new Set(existing.map((r) => r.name));
  const name = await vscode.window.showInputBox({
    title: `New environment in ${project}`,
    value: existing.length ? "" : "development",
    validateInput: (value) => {
      if (!isNewName(value)) return "Use letters, digits, -, _ and ., starting with a letter or digit.";
      if (taken.has(value)) return `${project} already has ${value}.`;
      return undefined;
    },
    ignoreFocusOut: true,
  });
  if (!name) return undefined;
  try {
    return await busy(`Creating ${project}/${name}…`, () =>
      session.ready!.json<EnvironmentRecord>(["env", "create", `${project}/${name}`], { cwd: folder.uri.fsPath }),
    );
  } catch (error) {
    void vscode.window.showErrorMessage(createFailure(`${project}/${name}`, error));
    return undefined;
  }
}

async function announce(fileUri: vscode.Uri, environment: string): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    `This folder now uses ${environment}. Commit dopbase.json so teammates get the same project; it holds no secrets.`,
    "Open dopbase.json",
  );
  if (choice) await vscode.window.showTextDocument(fileUri);
}

function createFailure(ref: string, error: unknown): string {
  const cliError = asCliError(error);
  return writeFailure(`Couldn't create ${ref}`, cliError.message, cliError.connection).text;
}
