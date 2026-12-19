import * as vscode from "vscode";
import type { Session } from "./session";

const SHOWN_KEY = "dopbase.walkthroughShown";

interface Method {
  label: string;
  detail: string;
  command?: string;
  open?: string;
}

function methods(): Method[] {
  const docs = { label: "$(book) Open the install guide", detail: "docs.dopbase.com", open: "https://docs.dopbase.com/guide/quick-start" };
  const npm = {
    label: "$(package) Install with npm",
    detail: "npm install --global dopbase",
    command: "npm install --global dopbase",
  };
  if (process.platform === "win32") {
    return [
      {
        label: "$(terminal-powershell) Run the PowerShell installer",
        detail: "irm https://dopbase.com/install.ps1 | iex   (installs to %LOCALAPPDATA%\\Programs\\Dopbase)",
        command: "irm https://dopbase.com/install.ps1 | iex",
      },
      npm,
      docs,
    ];
  }
  return [
    {
      label: "$(terminal) Run the install script",
      detail: "curl -fsSL https://dopbase.com/install.sh | sh   (installs to ~/.local/bin)",
      command: "curl -fsSL https://dopbase.com/install.sh | sh",
    },
    npm,
    docs,
  ];
}

/**
 * "Install the dopbase CLI". The installer runs in a visible terminal only
 * after the user picks it; afterwards the extension looks for the binary
 * again, including ~/.local/bin, which a Dock-started VS Code doesn't have
 * on PATH.
 */
export async function installCli(session: Session): Promise<void> {
  const state = session.cli;
  const title =
    state.kind === "too-old"
      ? `dopbase ${state.version} is older than 0.2.5. Update it`
      : "Install the dopbase CLI";
  const choice = await vscode.window.showQuickPick(
    [...methods(), { label: "$(check) I've installed it", detail: "Look for dopbase again" }],
    { title, placeHolder: "The extension runs the dopbase CLI for everything it does" },
  );
  if (!choice) return;
  if ("open" in choice && choice.open) {
    await vscode.env.openExternal(vscode.Uri.parse(choice.open));
    return;
  }
  if ("command" in choice && choice.command) {
    // The Windows installer is a PowerShell one-liner; cmd or Git Bash as the default shell can't run it.
    const powershell = process.platform === "win32" && choice.command.startsWith("irm ");
    const terminal = vscode.window.createTerminal({
      name: "Install Dopbase",
      iconPath: new vscode.ThemeIcon("cloud-download"),
      shellPath: powershell ? "powershell.exe" : undefined,
    });
    terminal.show();
    terminal.sendText(choice.command);
    const next = await vscode.window.showInformationMessage(
      "When the installer finishes, check for dopbase again.",
      "Check again",
    );
    if (!next) return;
  }
  const found = await session.locate();
  if (found.kind === "ready") {
    void vscode.window.showInformationMessage(`Found dopbase ${found.cli.version} at ${found.cli.path}.`);
    await session.refreshAll();
  } else if (found.kind === "missing") {
    const more = await vscode.window.showWarningMessage(
      "Still can't find dopbase. If you installed it somewhere else, set dopbase.path to the binary.",
      "Open settings",
      "Show where I looked",
    );
    if (more === "Open settings") await vscode.commands.executeCommand("workbench.action.openSettings", "dopbase.path");
    if (more === "Show where I looked") session.log.show();
  }
}

/** `extensionId` is publisher.name, which the walkthrough id starts with. */
export async function openWalkthrough(extensionId: string): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.openWalkthrough", `${extensionId}#getStarted`, false);
}

/** The first time the CLI is missing on this machine, open the guide once. */
export async function welcomeIfMissing(session: Session, context: vscode.ExtensionContext): Promise<void> {
  if (session.cli.kind === "ready") return;
  if (!context.globalState.get<boolean>(SHOWN_KEY)) {
    await context.globalState.update(SHOWN_KEY, true);
    await openWalkthrough(context.extension.id);
    return;
  }
  const projectFiles = await vscode.workspace.findFiles("**/dopbase.{json,toml}", "**/node_modules/**", 1);
  if (!projectFiles.length) return;
  const choice = await vscode.window.showWarningMessage(
    "This project uses Dopbase, but the dopbase CLI isn't installed.",
    "Install Dopbase",
    "Get started",
  );
  if (choice === "Install Dopbase") await installCli(session);
  if (choice === "Get started") await openWalkthrough(context.extension.id);
}
