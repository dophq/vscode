import * as vscode from "vscode";
import { terminalArgs } from "./core/launch";
import { isProtected, type FolderView, type Session } from "./session";

interface Tracked {
  folder: string;
  environment: string;
  opened: number;
}

/**
 * Terminals that run the user's shell under `dopbase run`. Values go only
 * into that shell's process; the extension never holds them. A terminal
 * keeps the environment it started with, so after a switch the status bar
 * counts the ones still on the old environment.
 */
export class Terminals implements vscode.Disposable {
  private readonly tracked = new Map<vscode.Terminal, Tracked>();
  private firstSeen = false;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly session: Session) {
    this.subscriptions.push(
      vscode.window.registerTerminalProfileProvider("dopbase.terminal", {
        // As the default profile this runs for every new terminal, so when
        // Dopbase can't be used the user still gets a shell, marked as such.
        provideTerminalProfile: async () =>
          new vscode.TerminalProfile(
            (await this.options()) ?? {
              name: NO_SECRETS_NAME,
              message: "Dopbase couldn't start here, so this terminal runs without your secrets. The notification says why.",
            },
          ),
      }),
      vscode.window.onDidOpenTerminal((terminal) => this.adopt(terminal)),
      vscode.window.onDidCloseTerminal((terminal) => this.closed(terminal)),
    );
  }

  /** Opens a Dopbase terminal for the active folder. */
  async open(): Promise<void> {
    const options = await this.options();
    if (!options) return;
    vscode.window.createTerminal(options).show();
  }

  /**
   * The shell under `dopbase run` for the chosen folder, after the checks:
   * a usable sign-in, an environment, and a yes for a protected one.
   * Undefined when the user has to do something first; they've been told.
   */
  async options(): Promise<vscode.TerminalOptions | undefined> {
    const cli = this.session.ready;
    if (!cli) {
      void vscode.commands.executeCommand("dopbase.installCli");
      return undefined;
    }
    const folder = await this.session.chooseFolder("Open a Dopbase terminal for which folder?");
    if (!folder) return undefined;
    const view = this.session.view(folder) ?? (await this.session.refresh(folder));
    if (!(await ensureUsable(view, "open a terminal"))) return undefined;
    if (!(await confirmProtected(view, "Open a terminal"))) return undefined;

    const environment = view.environment!;
    const shell = vscode.env.shell || (process.platform === "win32" ? "powershell.exe" : "/bin/sh");
    return {
      name: `Dopbase · ${environment}`,
      shellPath: cli.path,
      shellArgs: terminalArgs(environment, shell, process.platform),
      cwd: folder.uri,
      iconPath: new vscode.ThemeIcon("key"),
      env: { DOPBASE_VSCODE_FOLDER: folder.uri.toString(), DOPBASE_VSCODE_ENV: environment },
    };
  }

  /** Terminals in `folder` that started on another environment than `environment`. */
  staleCount(folder: vscode.WorkspaceFolder, environment: string): number {
    let count = 0;
    for (const entry of this.tracked.values()) {
      if (entry.folder === folder.uri.toString() && entry.environment !== environment) count++;
    }
    return count;
  }

  /** Closes the stale terminals and opens one on the current environment for each. */
  async restartStale(): Promise<void> {
    const folder = this.session.activeFolder();
    const view = folder && this.session.view(folder);
    if (!folder || !view?.environment) return;
    const stale = [...this.tracked].filter(
      ([, entry]) => entry.folder === folder.uri.toString() && entry.environment !== view.environment,
    );
    if (!stale.length) return;
    const count = stale.length === 1 ? "1 terminal" : `${stale.length} terminals`;
    const go = await vscode.window.showWarningMessage(
      `Reopen ${count} on ${view.environment}?`,
      { modal: true, detail: "Anything still running in them stops." },
      "Reopen",
    );
    if (go !== "Reopen") return;
    const options = await this.options();
    if (!options) return;
    for (const [terminal] of stale) terminal.dispose();
    for (let i = 0; i < stale.length; i++) vscode.window.createTerminal(options).show();
  }

  /**
   * Profile terminals are created by VS Code, not by `open()`, so both are
   * recognized here by the variables `options()` sets.
   */
  private adopt(terminal: vscode.Terminal): void {
    const options = terminal.creationOptions as vscode.TerminalOptions;
    const folder = options.env?.DOPBASE_VSCODE_FOLDER;
    const environment = options.env?.DOPBASE_VSCODE_ENV;
    const first = !this.firstSeen;
    this.firstSeen = true;
    if (!folder || !environment) {
      if (first && options.name !== NO_SECRETS_NAME) this.explainPlainFirstTerminal();
      return;
    }
    this.tracked.set(terminal, { folder, environment, opened: Date.now() });
    this.changed.fire();
  }

  private closed(terminal: vscode.Terminal): void {
    const entry = this.tracked.get(terminal);
    if (!entry) return;
    this.tracked.delete(terminal);
    this.changed.fire();
    const code = terminal.exitStatus?.code;
    // A shell the user exits ends normally; `dopbase run` refusing to start
    // ends within a few seconds with its own exit code.
    if (code !== undefined && code !== 0 && Date.now() - entry.opened < 10_000) {
      void this.explainFailure(entry, code);
    }
  }

  private async explainFailure(entry: Tracked, code: number): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(entry.folder));
    const view = folder && (await this.session.refresh(folder));
    let message = `The Dopbase terminal for ${entry.environment} stopped (exit code ${code}).`;
    const actions: string[] = [];
    if (!view || view.access.kind !== "allowed") {
      message += " You're not signed in with a login or personal token that can read it.";
      actions.push("Sign in");
    } else if (view.keysError?.forbidden) {
      message += " Your access to this environment doesn't include reading values.";
    } else {
      actions.push("Show log");
    }
    const choice = await vscode.window.showWarningMessage(message, ...actions);
    if (choice === "Sign in") await vscode.commands.executeCommand("dopbase.signIn");
    if (choice === "Show log") this.session.log.show();
  }

  /**
   * Sets the Dopbase profile as this workspace's default terminal, after
   * saying where VS Code keeps that choice.
   */
  async makeDefault(): Promise<void> {
    const key = { darwin: "osx", win32: "windows" }[process.platform as string] ?? "linux";
    const choice = await vscode.window.showWarningMessage(
      "Make Dopbase this workspace's default terminal?",
      {
        modal: true,
        detail:
          "VS Code saves this in .vscode/settings.json. If your team commits that file, teammates without the Dopbase extension get a broken default terminal, so keep it out of git or set it in your user settings instead.",
      },
      "Make it the default",
    );
    if (choice !== "Make it the default") return;
    await vscode.workspace
      .getConfiguration("terminal.integrated")
      .update(`defaultProfile.${key}`, "Dopbase", vscode.ConfigurationTarget.Workspace);
    void vscode.window.showInformationMessage("New terminals in this workspace now open with your Dopbase secrets.");
  }

  /**
   * VS Code starts a window's first terminal before extension terminal
   * profiles are loaded, so with Dopbase as the default it is a plain shell.
   * Its own JavaScript Debug Terminal behaves the same. Say so once.
   */
  private explainPlainFirstTerminal(): void {
    const key = { darwin: "osx", win32: "windows" }[process.platform as string] ?? "linux";
    const profile = vscode.workspace.getConfiguration("terminal.integrated").get<string>(`defaultProfile.${key}`);
    if (profile !== "Dopbase") return;
    offer(
      vscode.window.showInformationMessage(
        "This first terminal doesn't have your Dopbase secrets: VS Code opens it before extension profiles load. New terminals use Dopbase.",
        "Open a Dopbase terminal",
      ),
      "dopbase.openTerminal",
    );
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
    this.changed.dispose();
  }
}

/**
 * Checks the folder is ready for something that needs secrets, and offers
 * the next step when it isn't. `doing` finishes the sentence "to …".
 */
const NO_SECRETS_NAME = "Terminal (no Dopbase secrets)";

export async function ensureUsable(view: FolderView, doing: string): Promise<boolean> {
  if (view.access.kind === "signed-out") {
    offer(vscode.window.showWarningMessage(`Sign in to Dopbase to ${doing}.`, "Sign in"), "dopbase.signIn");
    return false;
  }
  if (view.access.kind === "refused" && view.access.reason === "unverified") {
    offer(vscode.window.showWarningMessage(
      `Can't reach ${view.status?.server ?? "the server"} to confirm your token, so Dopbase can't ${doing} yet.`,
      "Try again",
    ), "dopbase.refresh");
    return false;
  }
  if (view.access.kind === "refused") {
    offer(vscode.window.showErrorMessage(
      "The dopbase CLI is signed in with a runner or AI agent token. The extension only works with your login or your own personal token.",
      "Sign in as yourself",
    ), "dopbase.signIn");
    return false;
  }
  if (!view.environment) {
    offer(vscode.window.showWarningMessage(`Pick a Dopbase environment to ${doing}.`, "Pick environment"), "dopbase.pickEnvironment");
    return false;
  }
  return true;
}

/**
 * Shows the next step without waiting for an answer: callers such as the
 * terminal profile provider must not hang on a notification nobody clicks.
 */
function offer(message: Thenable<string | undefined>, command: string): void {
  void message.then((choice) => {
    if (choice) void vscode.commands.executeCommand(command);
  });
}

/** A protected environment needs a yes every time something runs against it. */
export async function confirmProtected(view: FolderView, action: string): Promise<boolean> {
  if (!isProtected(view)) return true;
  const choice = await vscode.window.showWarningMessage(
    `${view.environment} is a protected environment.`,
    { modal: true, detail: `${action} with its secrets anyway?` },
    "Continue",
  );
  return choice === "Continue";
}
