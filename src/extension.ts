import * as vscode from "vscode";
import { busy } from "./progress";
import { signIn, signOut, type SignInMethod } from "./auth";
import { SecretCompletion } from "./completion";
import { NodeDebugProvider, PythonDebugProvider } from "./debug";
import { MissingKeys } from "./diagnostics";
import { DotenvSuggestions, importDotenv } from "./dotenvImport";
import { pickEnvironment } from "./environmentPicker";
import {
  cloneEnvironment,
  compareEnvironments,
  editEnvironment,
  exportEnvironment,
  openAdmin,
  useEnvironment,
} from "./environments";
import { SecretHover } from "./hover";
import { installCli, openWalkthrough, welcomeIfMissing } from "./install";
import { Log } from "./log";
import {
  copySecretName,
  deleteSecret,
  generateSecret,
  newSecret,
  revealSecret,
  secretHistory,
  setSecret,
} from "./secrets";
import { confirmServer, switchServer } from "./server";
import { Session, type FolderView } from "./session";
import { setupProject } from "./setup";
import { SidebarProvider } from "./sidebar";
import { StatusBar } from "./statusBar";
import { DopbaseTasks } from "./tasks";
import { Terminals } from "./terminals";
import { SecretsTree } from "./tree";
import { checkForUpdates } from "./updates";
import { KeyUsage } from "./usage";

export function activate(context: vscode.ExtensionContext): void {
  // package.json already opts out of untrusted workspaces; this covers hosts
  // that activate anyway. A cloned repo's project file can name any server.
  if (!vscode.workspace.isTrusted) {
    context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => start(context)));
    return;
  }
  start(context);
}

function start(context: vscode.ExtensionContext): void {
  const log = new Log();
  const session = new Session(context, log);
  const terminals = new Terminals(session);
  const statusBar = new StatusBar(session, terminals);
  const missing = new MissingKeys(session);
  const sidebar = new SidebarProvider(session, terminals);
  const usage = new KeyUsage();
  const tree = new SecretsTree(session, usage);
  const dotenv = new DotenvSuggestions(session, context);
  context.subscriptions.push(log, session, terminals, statusBar, missing, sidebar, usage, tree, dotenv);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewId, sidebar),
    vscode.window.createTreeView(SecretsTree.viewId, { treeDataProvider: tree, showCollapseAll: true }),
    vscode.tasks.registerTaskProvider(DopbaseTasks.type, new DopbaseTasks(session)),
  );

  const files: vscode.DocumentSelector = { scheme: "file" };
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(files, new SecretHover(session)),
    vscode.languages.registerCompletionItemProvider(files, new SecretCompletion(session), ".", '"', "'", "`", "("),
    vscode.debug.registerDebugConfigurationProvider("node", new NodeDebugProvider(session)),
    vscode.debug.registerDebugConfigurationProvider("pwa-node", new NodeDebugProvider(session)),
    vscode.debug.registerDebugConfigurationProvider("debugpy", new PythonDebugProvider(session)),
    vscode.debug.registerDebugConfigurationProvider("python", new PythonDebugProvider(session)),
  );

  const command = (id: string, run: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, run));
  command("dopbase.signIn", (method?: SignInMethod) => signIn(session, method));
  command("dopbase.confirmServer", () => confirmServer(session));
  command("dopbase.signOut", () => signOut(session));
  command("dopbase.switchServer", () => switchServer(session, context));
  command("dopbase.pickEnvironment", () => pickEnvironment(session));
  command("dopbase.openTerminal", () => terminals.open());
  command("dopbase.makeTerminalDefault", () => terminals.makeDefault());
  command("dopbase.restartTerminals", () => terminals.restartStale());
  command("dopbase.installCli", () => installCli(session));
  command("dopbase.getStarted", () => openWalkthrough(context.extension.id));
  command("dopbase.showLog", () => log.show());
  command("dopbase.revealSecret", (args: unknown) => revealSecret(session, args));
  command("dopbase.addSecret", (args: unknown) => setSecret(session, args));
  command("dopbase.setSecret", (args: unknown) => setSecret(session, args));
  command("dopbase.generateSecret", (args: unknown) => generateSecret(session, args));
  command("dopbase.deleteSecret", (args: unknown) => deleteSecret(session, args));
  command("dopbase.copySecretName", (args: unknown) => copySecretName(session, args));
  command("dopbase.secretHistory", (args: unknown) => secretHistory(session, args));
  command("dopbase.newSecret", (args: unknown) => newSecret(session, args));
  command("dopbase.useEnvironment", (args: unknown) => useEnvironment(session, args));
  command("dopbase.editEnvironment", (args: unknown) => editEnvironment(session, args));
  command("dopbase.exportEnvironment", (args: unknown) => exportEnvironment(session, args));
  command("dopbase.cloneEnvironment", (args: unknown) => cloneEnvironment(session, args));
  command("dopbase.compareEnvironments", (args: unknown) => compareEnvironments(session, args));
  command("dopbase.openAdmin", (args: unknown) => openAdmin(session, args));
  command("dopbase.setupProject", () => setupProject(session));
  command("dopbase.importDotenv", (uri?: vscode.Uri) => importDotenv(session, uri));
  command("dopbase.checkForUpdates", () => checkForUpdates(session, context, true));
  command("dopbase.refresh", () =>
    busy("Refreshing Dopbase…", async () => {
      await session.locate();
      await session.refreshAll();
      tree.refresh();
    }),
  );
  command("dopbase.toggleHoverValues", async () => {
    const config = vscode.workspace.getConfiguration("dopbase");
    const next = !config.get<boolean>("hover.showValues", true);
    await config.update("hover.showValues", next, vscode.ConfigurationTarget.Global);
    session.forgetValues();
    void vscode.window.showInformationMessage(next ? "Hover shows secret values again." : "Hover no longer shows secret values.");
  });

  // Refresh when something the CLI reads changes: a project file, the git
  // branch (the `branches` map), the setting that points at the binary.
  const watchers = [
    vscode.workspace.createFileSystemWatcher("**/dopbase.{json,toml}"),
    vscode.workspace.createFileSystemWatcher("**/.git/HEAD"),
  ];
  for (const watcher of watchers) {
    context.subscriptions.push(
      watcher,
      watcher.onDidChange((uri) => void refreshFor(session, uri)),
      watcher.onDidCreate((uri) => void refreshFor(session, uri)),
      watcher.onDidDelete((uri) => void refreshFor(session, uri)),
    );
  }
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration("dopbase.path")) {
        await session.locate();
        await session.refreshAll();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => session.refreshAll()),
    // Sign-ins and switches made in a plain terminal show up when the user comes back.
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) void session.refreshAllIfStale(15_000);
    }),
  );

  const prompts = new Prompts(session, context);
  context.subscriptions.push(session.onDidChange(() => prompts.check()));

  // Activation returns at once: a slow CLI or server must not hold up the
  // sidebar and the rest of VS Code.
  void (async () => {
    await session.locate();
    void welcomeIfMissing(session, context);
    await session.refreshAll();
    void checkForUpdates(session, context, false);
  })();
}

/** "Not now" on the sign-in prompt holds for this workspace; the sidebar and status bar still offer sign-in. */
const NOT_NOW_KEY = "dopbase.signInPromptDismissed";

async function refreshFor(session: Session, uri: vscode.Uri): Promise<void> {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) return;
  // A deleted file has no time; refresh for it.
  const changedAt = await Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    (stat) => stat.mtime,
    () => undefined,
  );
  session.refreshIfOlder(folder, changedAt);
}

/**
 * Notifications that point to the next step, at most once per folder per
 * session: a repo with a project file and nobody signed in, and a project
 * file naming a server the CLI wants confirmed in a terminal.
 */
class Prompts {
  private readonly asked = new Set<string>();

  constructor(
    private readonly session: Session,
    private readonly context: vscode.ExtensionContext,
  ) {}

  check(): void {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const view = this.session.view(folder);
      if (view) void this.consider(view);
    }
  }

  private async consider(view: FolderView): Promise<void> {
    const id = view.folder.uri.toString();
    const cli = this.session.ready;
    if (!cli || this.asked.has(id)) return;

    if (view.error?.needsTrust) {
      this.asked.add(id);
      const choice = await vscode.window.showWarningMessage(
        `${view.folder.name}: the project file names ${view.status?.server ?? "a server"}, and the dopbase CLI wants you to confirm it before sending your credentials.`,
        "Confirm in a terminal",
      );
      if (choice) await confirmServer(this.session);
      return;
    }
    if (view.status?.project_file && view.access.kind === "signed-out" && !this.context.workspaceState.get(NOT_NOW_KEY)) {
      this.asked.add(id);
      const project = view.status.project ? `${view.status.project} on ` : "";
      const choice = await vscode.window.showInformationMessage(
        `${view.folder.name} uses Dopbase (${project}${view.status.server}). Sign in to load its secrets.`,
        "Sign in",
        "Not now",
      );
      if (choice === "Sign in") await signIn(this.session);
      if (choice === "Not now") await this.context.workspaceState.update(NOT_NOW_KEY, true);
    }
  }
}

export function deactivate(): void {}
