import * as vscode from "vscode";
import { shouldWrap, shouldWrapPython, wrapNodeLaunch, wrapPythonLaunch, type NodeLaunchConfig, type PythonLaunchConfig } from "./core/launch";
import { usesDopbase, type FolderView, type Session } from "./session";
import { confirmProtected, ensureUsable } from "./terminals";

/**
 * F5 for Node: launch configurations run through `dopbase run`, with no
 * edits to launch.json. A folder without Dopbase set up is left alone, so
 * the extension never gets in the way of a project that doesn't use it.
 */
export class NodeDebugProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly session: Session) {}

  async resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
  ): Promise<vscode.DebugConfiguration | undefined> {
    const launch = config as NodeLaunchConfig;
    const cli = this.session.ready;
    if (!folder || !cli || !shouldWrap(launch, debugEnabled(folder))) return config;
    const view = await readyView(this.session, folder);
    if (view === "skip") return config;
    if (!view) return undefined;
    this.session.log.info(`Debugging "${config.name}" with ${view.environment} through dopbase run`);
    return { ...config, ...wrapNodeLaunch(launch, cli.path, view.environment!) };
  }
}

/**
 * F5 for Python (debugpy): the interpreter runs under `dopbase run`. This
 * hook runs after the Python extension has filled in the interpreter; when
 * it hasn't, the session starts without secrets and the log says why.
 */
export class PythonDebugProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly session: Session) {}

  async resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
  ): Promise<vscode.DebugConfiguration | undefined> {
    const launch = config as PythonLaunchConfig;
    const cli = this.session.ready;
    if (!folder || !cli || !shouldWrapPython(launch, debugEnabled(folder))) return config;
    const view = await readyView(this.session, folder);
    if (view === "skip") return config;
    if (!view) return undefined;
    const wrapped = wrapPythonLaunch(launch, cli.path, view.environment!);
    if (!wrapped) {
      this.session.log.warn(`"${config.name}" has no Python interpreter set yet, so it starts without Dopbase secrets.`);
      void vscode.window.showWarningMessage(
        `"${config.name}" started without your Dopbase secrets: no Python interpreter was chosen. Pick one with "Python: Select Interpreter" and start again.`,
      );
      return config;
    }
    this.session.log.info(`Debugging "${config.name}" with ${view.environment} through dopbase run`);
    return { ...config, ...wrapped };
  }
}

function debugEnabled(folder: vscode.WorkspaceFolder): boolean {
  return vscode.workspace.getConfiguration("dopbase", folder).get<boolean>("debug.enabled", true);
}

/** "skip" for a folder that doesn't use Dopbase; undefined when the user has to act first. */
async function readyView(session: Session, folder: vscode.WorkspaceFolder): Promise<FolderView | "skip" | undefined> {
  const view = session.view(folder) ?? (await session.refresh(folder));
  if (!usesDopbase(view)) return "skip";
  if (!(await ensureUsable(view, "debug with your secrets"))) return undefined;
  if (!(await confirmProtected(view, "Start debugging"))) return undefined;
  return view;
}
