import * as vscode from "vscode";
import { findEnvironment, treatAsProtected } from "./core/environment";
import { taskArgs } from "./core/launch";
import { isEnvironmentRef } from "./core/names";
import { usesDopbase, type FolderView, type Session } from "./session";
import { ensureUsable } from "./terminals";

/** A `"type": "dopbase"` entry in tasks.json. */
interface DopbaseTaskDefinition extends vscode.TaskDefinition {
  command: string;
  args?: string[];
  /** Defaults to the environment this window uses. */
  environment?: string;
  /**
   * Set on the run a protected-environment task starts once you confirm it,
   * so VS Code doesn't take it for the task that is still asking. Never
   * read: a tasks.json entry can't skip the question by setting it.
   */
  confirmed?: boolean;
}

/**
 * Tasks that run under `dopbase run`, so tasks.json entries and
 * preLaunchTask steps get the environment's secrets the way F5 does.
 * Offers the folder's package.json scripts; any command works in
 * tasks.json.
 *
 * VS Code calls provideTasks and resolveTask whenever it gathers tasks, at
 * startup and for the Run Task list, not only when one starts. So neither
 * shows anything. A task that can't run, or that needs a yes because its
 * environment is protected, gets a CustomExecution: its terminal opens only
 * when the task starts, and that is where it asks or explains. VS Code also
 * drops a provided task that has no execution, so every task carries one.
 */
export class DopbaseTasks implements vscode.TaskProvider {
  static readonly type = "dopbase";

  constructor(private readonly session: Session) {}

  async provideTasks(): Promise<vscode.Task[]> {
    const tasks: vscode.Task[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const view = this.session.view(folder);
      if (!this.session.ready || !view || !usesDopbase(view) || !view.environment) continue;
      for (const script of await packageScripts(folder)) {
        const definition: DopbaseTaskDefinition = { type: DopbaseTasks.type, command: "npm", args: ["run", script] };
        const task = this.build(folder, view, definition, `npm run ${script}`);
        if (task) tasks.push(task);
      }
    }
    return tasks;
  }

  async resolveTask(task: vscode.Task): Promise<vscode.Task | undefined> {
    const definition = task.definition as DopbaseTaskDefinition;
    const folder = typeof task.scope === "object" ? task.scope : this.session.activeFolder();
    if (!folder || typeof definition.command !== "string") return undefined;
    const view = this.session.view(folder) ?? (await this.session.refresh(folder));
    return this.build(folder, view, definition, task.name);
  }

  private build(folder: vscode.WorkspaceFolder, view: FolderView, definition: DopbaseTaskDefinition, name: string): vscode.Task | undefined {
    const cli = this.session.ready;
    if (!cli) return undefined;
    const environment = definition.environment ?? view.environment;
    const make = (execution: vscode.ShellExecution | vscode.CustomExecution) => {
      const task = new vscode.Task(definition, folder, name, "Dopbase", execution);
      if (environment) task.detail = `with ${environment}`;
      return task;
    };
    if (!environment || !isEnvironmentRef(environment) || view.access.kind !== "allowed") {
      return make(new vscode.CustomExecution(async () => new Explain(() => ensureUsable(view, "run this task"))));
    }
    const run = make(shellExecution(cli.path, folder, environment, definition));
    const record = view.environments && findEnvironment(view.environments, environment, view.status?.project);
    if (!treatAsProtected(record)) return run;
    const confirmed = new vscode.Task({ ...definition, confirmed: true }, folder, name, "Dopbase", run.execution);
    confirmed.detail = run.detail;
    confirmed.presentationOptions = run.presentationOptions;
    return make(new vscode.CustomExecution(async () => new AskFirst(environment, name, confirmed)));
  }
}

/** The terminal of a task that can't run: says why, then closes. */
class Explain implements vscode.Pseudoterminal {
  private readonly closed = new vscode.EventEmitter<number>();
  readonly onDidWrite = new vscode.EventEmitter<string>().event;
  readonly onDidClose = this.closed.event;

  constructor(private readonly explain: () => Promise<unknown>) {}

  open(): void {
    void this.explain().finally(() => this.closed.fire(1));
  }

  close(): void {}
}

/**
 * The terminal of a protected-environment task: asks, then starts the real
 * run and stays open until it ends, closing with its exit code. That keeps a
 * preLaunchTask or dependsOn chain waiting for the real command instead of
 * for the question.
 */
class AskFirst implements vscode.Pseudoterminal {
  private readonly written = new vscode.EventEmitter<string>();
  private readonly closed = new vscode.EventEmitter<number>();
  readonly onDidWrite = this.written.event;
  readonly onDidClose = this.closed.event;
  private running?: vscode.TaskExecution;
  private done = false;

  constructor(
    private readonly environment: string,
    private readonly name: string,
    private readonly run: vscode.Task,
  ) {}

  async open(): Promise<void> {
    const go = await vscode.window.showWarningMessage(
      `${this.environment} is a protected environment.`,
      { modal: true, detail: `Run "${this.name}" with its secrets anyway?` },
      "Continue",
    );
    if (go !== "Continue") {
      this.written.fire(`Not run: ${this.environment} is protected and you didn't confirm.\r\n`);
      this.finish(1);
      return;
    }
    this.written.fire(`Running "${this.name}" with ${this.environment} in its own terminal.\r\n`);
    // A fast command can end before executeTask resolves, so ends are kept
    // and checked again once the execution is known.
    const seen = new Map<vscode.TaskExecution, number>();
    const ended = vscode.tasks.onDidEndTaskProcess((event) => {
      if (event.execution === this.running) this.finish(event.exitCode ?? 1);
      else seen.set(event.execution, event.exitCode ?? 1);
    });
    // A task that ends without a process (it failed to start, or was
    // terminated before it ran) fires only onDidEndTask.
    const stopped = vscode.tasks.onDidEndTask((event) => {
      if (event.execution === this.running) setTimeout(() => this.finish(1), 500);
    });
    this.closed.event(() => {
      ended.dispose();
      stopped.dispose();
    });
    try {
      this.running = await vscode.tasks.executeTask(this.run);
      const code = seen.get(this.running);
      if (code !== undefined) this.finish(code);
    } catch (error) {
      this.written.fire(`Couldn't start it: ${error instanceof Error ? error.message : String(error)}\r\n`);
      this.finish(1);
    }
  }

  /** Closing this terminal stops the real run too. */
  close(): void {
    if (!this.done) this.running?.terminate();
  }

  private finish(code: number): void {
    if (this.done) return;
    this.done = true;
    this.closed.fire(code);
  }
}

function shellExecution(cli: string, folder: vscode.WorkspaceFolder, environment: string, definition: DopbaseTaskDefinition): vscode.ShellExecution {
  return new vscode.ShellExecution(cli, taskArgs(environment, definition.command, definition.args ?? []), { cwd: folder.uri.fsPath });
}

async function packageScripts(folder: vscode.WorkspaceFolder): Promise<string[]> {
  try {
    const raw = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, "package.json"));
    const scripts = (JSON.parse(new TextDecoder().decode(raw)) as { scripts?: Record<string, unknown> }).scripts ?? {};
    return Object.keys(scripts).filter((name) => /^[\w:.-]+$/.test(name));
  } catch {
    return [];
  }
}
