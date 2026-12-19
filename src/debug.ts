import * as vscode from "vscode";
import { shouldWrap, wrapNodeLaunch, type NodeLaunchConfig } from "./core/launch";
import { usesDopbase, type Session } from "./session";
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
    const enabled = vscode.workspace.getConfiguration("dopbase", folder).get<boolean>("debug.enabled", true);
    const launch = config as NodeLaunchConfig;
    const cli = this.session.ready;
    if (!folder || !cli || !shouldWrap(launch, enabled)) return config;

    const view = this.session.view(folder) ?? (await this.session.refresh(folder));
    if (!usesDopbase(view)) return config;
    if (!(await ensureUsable(view, "debug with your secrets"))) return undefined;
    if (!(await confirmProtected(view, "Start debugging"))) return undefined;

    this.session.log.info(`Debugging "${config.name}" with ${view.environment} through dopbase run`);
    return { ...config, ...wrapNodeLaunch(launch, cli.path, view.environment!) };
  }
}
