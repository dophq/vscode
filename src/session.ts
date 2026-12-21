import * as vscode from "vscode";
import { Cli, CliError, locateCli, type LocateResult } from "./cli";
import { credentialKey, decideAccess, type Access, type CliStatus } from "./core/identity";
import { findEnvironment, optedIn, treatAsProtected } from "./core/environment";
import { isEnvironmentRef } from "./core/names";
import { isSupported } from "./core/version";
import type { Log } from "./log";
import { busy } from "./progress";

/** One row of `dopbase --json env list`. */
export interface EnvironmentRecord {
  id: string;
  name: string;
  projectName: string;
  projectId: string;
  protected: boolean;
  secretCount: number;
  level?: string;
}

/** One row of `dopbase --json secret list <env>`. Never holds a value. */
export interface SecretMeta {
  key: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type CliState =
  | { kind: "locating" }
  | { kind: "missing"; searched: string[] }
  | { kind: "too-old"; path: string; version: string }
  | { kind: "ready"; cli: Cli };

export interface FolderView {
  folder: vscode.WorkspaceFolder;
  status?: CliStatus;
  /** Why `status` couldn't be read. */
  error?: CliError;
  access: Access;
  /** The environment this window uses: a pick from the picker, else what the CLI resolves. */
  environment?: string;
  /** Where `environment` came from, in words for the tooltip. */
  environmentSource?: string;
  picked: boolean;
  environments?: EnvironmentRecord[];
  record?: EnvironmentRecord;
  keys?: Map<string, SecretMeta>;
  keysError?: CliError;
}

const PICK_KEY = "dopbase.pickedEnvironment";
const VALUE_TTL_MS = 30_000;

export function envLabel(record: EnvironmentRecord): string {
  return `${record.projectName}/${record.name}`;
}

/**
 * Everything the extension knows about each workspace folder, read from the
 * CLI. The CLI resolves server, credential and environment itself (from
 * the project file, the branch, the saved default); this class never
 * re-implements that order, it only adds the window's own pick on top.
 */
export class Session implements vscode.Disposable {
  private cliState: CliState = { kind: "locating" };
  private readonly views = new Map<string, FolderView>();
  private readonly inFlight = new Map<string, Promise<FolderView>>();
  /** Folders asked to refresh while a load was running; they load once more after it. */
  private readonly again = new Set<string>();
  private lastRefreshAll = 0;
  private readonly verified = new Set<string>();
  /** Revealed values, in memory only, keyed by folder, environment and key. */
  private readonly values = new Map<string, { value: string; at: number }>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly keysChanged = new vscode.EventEmitter<string>();
  /** Fires with an environment reference after the extension changed its secrets. */
  readonly onDidChangeKeys = this.keysChanged.event;
  private readonly refreshStarted = new vscode.EventEmitter<Promise<FolderView>>();
  /** Fires when a folder starts loading, with the load, so views can show progress until it settles. */
  readonly onDidStartRefresh = this.refreshStarted.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly log: Log,
  ) {}

  get cli(): CliState {
    return this.cliState;
  }

  /** The CLI, or undefined when it's missing or too old. */
  get ready(): Cli | undefined {
    return this.cliState.kind === "ready" ? this.cliState.cli : undefined;
  }

  async locate(): Promise<CliState> {
    const configured = vscode.workspace.getConfiguration("dopbase").get<string>("path", "");
    const result: LocateResult = await locateCli(configured);
    if (!result.found) {
      this.cliState = { kind: "missing", searched: result.searched };
      this.log.warn(`dopbase not found. Looked in: ${result.searched.join(", ")}`);
    } else if (!isSupported(result.found.version)) {
      this.cliState = { kind: "too-old", ...result.found };
      this.log.warn(`dopbase ${result.found.version} at ${result.found.path} is older than this extension supports.`);
    } else {
      this.cliState = { kind: "ready", cli: new Cli(result.found.path, result.found.version, this.log) };
      this.log.info(`Using dopbase ${result.found.version} at ${result.found.path}`);
    }
    await vscode.commands.executeCommand("setContext", "dopbase.cliFound", this.cliState.kind === "ready");
    this.changed.fire();
    return this.cliState;
  }

  view(folder: vscode.WorkspaceFolder): FolderView | undefined {
    return this.views.get(folder.uri.toString());
  }

  /** Whether the folder is loading right now. */
  refreshing(folder: vscode.WorkspaceFolder): boolean {
    return this.inFlight.has(folder.uri.toString());
  }

  /** The folder of the active editor, else the only or first workspace folder. */
  activeFolder(): vscode.WorkspaceFolder | undefined {
    const editor = vscode.window.activeTextEditor;
    const fromEditor = editor && vscode.workspace.getWorkspaceFolder(editor.document.uri);
    return fromEditor ?? vscode.workspace.workspaceFolders?.[0];
  }

  /** Asks which folder when there are several, unless one is active. */
  async chooseFolder(placeHolder: string): Promise<vscode.WorkspaceFolder | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length <= 1) return folders[0];
    const active = this.activeFolder();
    if (active && vscode.window.activeTextEditor) return active;
    return vscode.window.showWorkspaceFolderPick({ placeHolder });
  }

  picked(folder: vscode.WorkspaceFolder): string | undefined {
    return this.context.workspaceState.get<Record<string, string>>(PICK_KEY, {})[folder.uri.toString()];
  }

  async setPicked(folder: vscode.WorkspaceFolder, environment: string | undefined): Promise<void> {
    const all = { ...this.context.workspaceState.get<Record<string, string>>(PICK_KEY, {}) };
    if (environment) all[folder.uri.toString()] = environment;
    else delete all[folder.uri.toString()];
    await this.context.workspaceState.update(PICK_KEY, all);
    this.values.clear();
    await this.refresh(folder);
  }

  async refreshAll(): Promise<void> {
    this.lastRefreshAll = Date.now();
    await Promise.all((vscode.workspace.workspaceFolders ?? []).map((folder) => this.refresh(folder)));
  }

  /**
   * For window focus: sign-ins and switches made in a plain terminal show
   * up when the user comes back, without a round of CLI calls on every
   * alt-tab.
   */
  async refreshAllIfStale(maxAgeMs: number): Promise<void> {
    if (Date.now() - this.lastRefreshAll < maxAgeMs) return;
    await this.refreshAll();
  }

  /**
   * Re-reads status, environments and key names for one folder. A call made
   * while a load is running waits for one more load after it, because what
   * changed (a sign-in that just finished, a new pick) may have happened
   * after the running load read its status.
   */
  refresh(folder: vscode.WorkspaceFolder): Promise<FolderView> {
    const id = folder.uri.toString();
    if (this.inFlight.has(id)) {
      this.again.add(id);
      return this.inFlight.get(id)!;
    }
    const load = this.loadUntilSettled(folder, id);
    this.inFlight.set(id, load);
    this.refreshStarted.fire(load);
    this.changed.fire();
    return load;
  }

  private async loadUntilSettled(folder: vscode.WorkspaceFolder, id: string): Promise<FolderView> {
    try {
      let view = await this.load(folder);
      while (this.again.delete(id)) view = await this.load(folder);
      return view;
    } finally {
      this.inFlight.delete(id);
      this.changed.fire();
    }
  }

  private async load(folder: vscode.WorkspaceFolder): Promise<FolderView> {
    const cli = this.ready;
    const picked = this.picked(folder);
    const view: FolderView = { folder, access: { kind: "signed-out" }, picked: Boolean(picked) };
    if (!cli) return this.store(view);

    const cwd = folder.uri.fsPath;
    try {
      view.status = await cli.json<CliStatus>(["status"], { cwd });
    } catch (error) {
      view.error = asCliError(error);
      return this.store(view);
    }

    const key = credentialKey(view.status);
    view.access = decideAccess(view.status, this.verified.has(key));
    if (view.access.kind === "allowed" && view.status.server_status === "connected") this.verified.add(key);

    const environment = picked ?? view.status.environment ?? undefined;
    if (environment && !isEnvironmentRef(environment)) {
      // Not echoed: the value comes from repository content.
      view.error = new CliError("The environment named for this folder isn't a valid Dopbase environment name.", undefined, undefined, null);
      return this.store(view);
    }
    view.environment = environment;
    view.environmentSource = picked ? "your pick for this window" : describeSource(view.status);

    // A personal token the server hasn't answered for yet, often because the
    // project file's server isn't trusted. `env list` either answers for it
    // or fails with the reason (trust, sign-in), which the prompts act on.
    const unverified = view.access.kind === "refused" && view.access.reason === "unverified";
    if (view.access.kind !== "allowed" && !unverified) return this.store(view);

    try {
      view.environments = await cli.json<EnvironmentRecord[]>(["env", "list"], { cwd });
      if (unverified) {
        // Offline, status can't tell an AI agent token from a personal one,
        // so ask again now that the server answers and decide on that.
        view.status = await cli.json<CliStatus>(["status"], { cwd });
        view.access = decideAccess(view.status, false);
        if (view.access.kind !== "allowed") return this.store(view);
        if (view.status.server_status === "connected") this.verified.add(credentialKey(view.status));
      }
      view.record = view.environment ? findEnvironment(view.environments, view.environment, view.status.project) : undefined;
    } catch (error) {
      view.error = asCliError(error);
      if (view.access.kind !== "allowed") return this.store(view);
    }

    if (view.environment) {
      try {
        const keys = await cli.json<SecretMeta[]>(["secret", "list", view.environment], { cwd });
        view.keys = new Map(keys.map((meta) => [meta.key, meta]));
      } catch (error) {
        view.keysError = asCliError(error);
      }
    }
    return this.store(view);
  }

  private async store(view: FolderView): Promise<FolderView> {
    this.views.set(view.folder.uri.toString(), view);
    const active = this.activeFolder();
    const current = active ? this.views.get(active.uri.toString()) : view;
    await Promise.all([
      vscode.commands.executeCommand("setContext", "dopbase.signedIn", current?.access.kind === "allowed"),
      vscode.commands.executeCommand("setContext", "dopbase.serverReachable", current?.status?.server_status === "connected"),
      vscode.commands.executeCommand("setContext", "dopbase.environmentReady", Boolean(current?.keys)),
    ]);
    this.changed.fire();
    return view;
  }

  /**
   * One secret's value through `secret get --reveal`. Only a personal token
   * reveals without a prompt; a login needs a password in a terminal, so
   * callers only use this for token sign-ins. The value stays in memory
   * for 30 seconds and is never logged.
   */
  async revealValue(folder: vscode.WorkspaceFolder, environment: string, key: string): Promise<string> {
    const cli = this.ready;
    if (!cli) throw new CliError("The dopbase CLI isn't available.", undefined, undefined, null);
    const id = `${folder.uri.toString()}|${environment}|${key}`;
    const cached = this.values.get(id);
    if (cached && Date.now() - cached.at < VALUE_TTL_MS) return cached.value;
    const result = await cli.json<{ key: string; value: string; version: number }>(
      ["secret", "get", environment, key, "--reveal"],
      { cwd: folder.uri.fsPath },
    );
    this.values.set(id, { value: result.value, at: Date.now() });
    return result.value;
  }

  forgetValues(): void {
    this.values.clear();
  }

  /**
   * After the extension set, generated, deleted or rolled back a secret, or
   * imported a file: a revealed value may be out of date, and the tree and
   * the folder's key list are.
   */
  async afterWrite(folder: vscode.WorkspaceFolder, environment: string): Promise<void> {
    this.values.clear();
    this.keysChanged.fire(environment);
    await busy("Refreshing Dopbase…", () => this.refresh(folder));
  }

  dispose(): void {
    this.values.clear();
    this.changed.dispose();
    this.keysChanged.dispose();
    this.refreshStarted.dispose();
  }
}

export function usesDopbase(view: FolderView): boolean {
  return optedIn(view.status?.project_file, view.picked);
}

export function isProtected(view: FolderView): boolean {
  return treatAsProtected(view.record);
}

export function asCliError(error: unknown): CliError {
  if (error instanceof CliError) return error;
  return new CliError(error instanceof Error ? error.message : String(error), undefined, undefined, null);
}

/** Where the CLI got the environment, as words for the UI. */
export function describeSource(status: CliStatus): string | undefined {
  const source = status.environment_source;
  if (!source) return undefined;
  if (source.startsWith("branch ")) return `the git ${source} in the project file`;
  if (source === "DOPBASE_ENV") return "DOPBASE_ENV";
  if (source === status.config_file) return "your saved default";
  if (source === status.project_file) return "the project file";
  return source;
}
