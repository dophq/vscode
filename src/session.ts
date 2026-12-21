import * as vscode from "vscode";
import { Cli, CliError, locateCli, type LocateResult } from "./cli";
import { credentialKey, decideAccess, type Access, type CliStatus } from "./core/identity";
import { alreadyRead, lastGood, reconnectDelayMs, type Listed } from "./core/connection";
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

export interface KeysChange {
  environment: string;
  keys?: SecretMeta[];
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
  /** When `environments` and `keys` were read from the server. Earlier than the load when they were kept from before. */
  environmentsAt?: number;
  keysAt?: number;
  /** Why this load couldn't reach the server. Lists read before stay, as of their time. */
  offline?: CliError;
  /** The server answered a list read in this load, or `status` reached it. */
  reachable: boolean;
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
  private located?: Promise<CliState>;
  private readonly views = new Map<string, FolderView>();
  private readonly inFlight = new Map<string, Promise<FolderView>>();
  /** When the latest load of each folder started, to skip file events it already saw. */
  private readonly loadStarted = new Map<string, number>();
  /** Folders asked to refresh while a load was running; they load once more after it. */
  private readonly again = new Set<string>();
  private lastRefreshAll = 0;
  private readonly verified = new Set<string>();
  /** Revealed values, in memory only, keyed by folder, environment and key. */
  private readonly values = new Map<string, { value: string; at: number }>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly keysChanged = new vscode.EventEmitter<KeysChange>();
  /** Fires after the extension changed an environment's secrets, with its new key list when it has one. */
  readonly onDidChangeKeys = this.keysChanged.event;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectAttempt = 0;
  /** When the next reconnect attempt runs, while a folder can't reach its server. */
  reconnectAt?: number;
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

  locate(): Promise<CliState> {
    this.located = this.find();
    return this.located;
  }

  private async find(): Promise<CliState> {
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
    // Offline, coming back is the moment to try again.
    if (!this.offline && Date.now() - this.lastRefreshAll < maxAgeMs) return;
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

  /**
   * The folder's view as of now, for a read that follows no change of its
   * own: joins a load that is already running instead of queueing another
   * one after it, as refresh does.
   */
  current(folder: vscode.WorkspaceFolder): Promise<FolderView> {
    return this.inFlight.get(folder.uri.toString()) ?? this.refresh(folder);
  }

  /**
   * For a file event: refreshes unless a load started after the file
   * changed, which has already read it. The extension's own write of
   * dopbase.json is followed by a refresh, so its file event is skipped.
   */
  refreshIfOlder(folder: vscode.WorkspaceFolder, changedAt: number | undefined): void {
    if (alreadyRead(this.loadStarted.get(folder.uri.toString()), changedAt)) return;
    void this.refresh(folder);
  }

  /** Whether some folder couldn't reach its server on its last load. */
  get offline(): boolean {
    return this.offlineFolders().length > 0;
  }

  private offlineFolders(): vscode.WorkspaceFolder[] {
    return (vscode.workspace.workspaceFolders ?? []).filter((folder) => this.views.get(folder.uri.toString())?.offline);
  }

  /**
   * While a folder can't reach its server, loads it again after 5, 10, 20,
   * 40, then every 60 seconds, so the window catches up on its own when the
   * network or the server comes back. An unfocused window waits for focus,
   * which tries at once, so a window left in the background stays quiet.
   */
  private scheduleReconnect(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectAt = undefined;
    if (!this.offline) {
      this.reconnectAttempt = 0;
      return;
    }
    // A load still running schedules again when it ends.
    if (this.inFlight.size) return;
    const delay = reconnectDelayMs(this.reconnectAttempt);
    this.reconnectAt = Date.now() + delay;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectAt = undefined;
      if (!vscode.window.state.focused) {
        this.changed.fire();
        return;
      }
      this.reconnectAttempt++;
      for (const folder of this.offlineFolders()) void this.refresh(folder);
    }, delay);
  }

  private async loadUntilSettled(folder: vscode.WorkspaceFolder, id: string): Promise<FolderView> {
    try {
      let view = await this.load(folder);
      while (this.again.delete(id)) view = await this.load(folder);
      return view;
    } finally {
      this.inFlight.delete(id);
      this.scheduleReconnect();
      this.changed.fire();
    }
  }

  private async load(folder: vscode.WorkspaceFolder): Promise<FolderView> {
    // A read asked for before the CLI is found would look signed out.
    if (this.cliState.kind === "locating") await this.located;
    this.loadStarted.set(folder.uri.toString(), Date.now());
    const cli = this.ready;
    const picked = this.picked(folder);
    const previous = this.view(folder);
    const view: FolderView = { folder, access: { kind: "signed-out" }, picked: Boolean(picked), reachable: false };
    if (!cli) return this.store(view);

    const cwd = folder.uri.fsPath;
    try {
      view.status = await cli.json<CliStatus>(["status"], { cwd });
    } catch (error) {
      view.error = asCliError(error);
      return this.store(view);
    }

    view.reachable = view.status.server_status === "connected";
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

    // Already allowed: the key list doesn't depend on the environment list,
    // so both run at once and the load costs one round trip less. The
    // unverified path stays in order, because `env list` decides whether
    // the credential may read keys at all.
    const keys = !unverified && view.environment ? this.listKeys(cli, view.environment, cwd) : undefined;
    try {
      view.environments = await cli.json<EnvironmentRecord[]>(["env", "list"], { cwd });
      // `status` gives up on a server slower than about 3 seconds and says
      // offline; a list that came back says otherwise.
      view.reachable = true;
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
      if (view.access.kind !== "allowed") {
        // An unconfirmed token with the server down still needs the reconnect.
        if (view.error.connection) view.offline = view.error;
        return this.store(view);
      }
    }

    // Couldn't reach the server: keep what this account read before, so a
    // dropped connection doesn't empty the tree or forget which environments
    // are protected.
    const now = Date.now();
    const account = credentialKey(view.status);
    const environments = lastGood(view.environments, view.error?.connection, listedEnvironments(previous), account, now);
    view.environments = environments.value;
    view.environmentsAt = environments.at;
    if (environments.stale && view.environment) view.record = findEnvironment(environments.value!, view.environment, view.status.project);

    if (view.environment) {
      const result = await (keys ?? this.listKeys(cli, view.environment, cwd));
      if (result instanceof CliError) view.keysError = result;
      else view.reachable = true;
      const fresh = result instanceof CliError ? undefined : result;
      const failure = result instanceof CliError ? result.connection : undefined;
      const kept = lastGood(fresh, failure, listedKeys(previous), `${account}|${view.environment}`, now);
      view.keys = kept.value;
      view.keysAt = kept.at;
    }
    view.offline = [view.error, view.keysError].find((error) => error?.connection);
    if (view.offline) view.reachable = false;
    return this.store(view);
  }

  private async listKeys(cli: Cli, environment: string, cwd: string): Promise<Map<string, SecretMeta> | CliError> {
    try {
      const keys = await cli.json<SecretMeta[]>(["secret", "list", environment], { cwd });
      return new Map(keys.map((meta) => [meta.key, meta]));
    } catch (error) {
      return asCliError(error);
    }
  }

  private async store(view: FolderView): Promise<FolderView> {
    this.views.set(view.folder.uri.toString(), view);
    const active = this.activeFolder();
    const current = active ? this.views.get(active.uri.toString()) : view;
    await Promise.all([
      vscode.commands.executeCommand("setContext", "dopbase.signedIn", current?.access.kind === "allowed"),
      vscode.commands.executeCommand("setContext", "dopbase.serverReachable", Boolean(current?.reachable)),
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
    const view = this.view(folder);
    const cli = this.ready;
    const record = view?.environments && findEnvironment(view.environments, environment, view.status?.project);
    if (!view || !cli || !record || view.offline || this.inFlight.has(folder.uri.toString())) {
      // A new environment, a view that is changing anyway, or one that
      // couldn't reach the server, which this write just did: read it all.
      this.keysChanged.fire({ environment });
      await busy("Refreshing Dopbase…", () => this.refresh(folder));
      return;
    }
    // Only this environment's keys changed, so one `secret list` brings the
    // view up to date instead of the three calls of a full load.
    const keys = await busy("Refreshing Dopbase…", () => this.listKeys(cli, environment, folder.uri.fsPath));
    // A load that finished meanwhile replaced the view; patching the old
    // one would undo it, so read everything again.
    if (keys instanceof CliError || this.view(folder) !== view) {
      this.keysChanged.fire({ environment });
      await this.refresh(folder);
      return;
    }
    record.secretCount = keys.size;
    if (view.record?.id === record.id) {
      view.keys = keys;
      view.keysAt = Date.now();
      view.keysError = undefined;
    }
    await this.store(view);
    this.keysChanged.fire({ environment, keys: [...keys.values()] });
  }

  dispose(): void {
    clearTimeout(this.reconnectTimer);
    this.values.clear();
    this.changed.dispose();
    this.keysChanged.dispose();
    this.refreshStarted.dispose();
  }
}

function listedEnvironments(view: FolderView | undefined): Listed<EnvironmentRecord[]> | undefined {
  if (!view?.status) return undefined;
  return { identity: credentialKey(view.status), value: view.environments, at: view.environmentsAt };
}

function listedKeys(view: FolderView | undefined): Listed<Map<string, SecretMeta>> | undefined {
  if (!view?.status || !view.environment) return undefined;
  return { identity: `${credentialKey(view.status)}|${view.environment}`, value: view.keys, at: view.keysAt };
}

/** When the oldest list on show was read, while the folder can't reach its server. */
export function shownAsOf(view: FolderView): number | undefined {
  if (!view.offline) return undefined;
  const times = [view.environments && view.environmentsAt, view.keys && view.keysAt].filter((at): at is number => typeof at === "number");
  return times.length ? Math.min(...times) : undefined;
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
