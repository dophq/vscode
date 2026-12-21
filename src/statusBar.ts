import * as vscode from "vscode";
import { clock } from "./progress";
import { shownAsOf, type FolderView, type Session } from "./session";
import type { Terminals } from "./terminals";

/** One status bar item: what this window uses, or the next thing to do. */
export class StatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem("dopbase.status", vscode.StatusBarAlignment.Left, 50);
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly session: Session,
    private readonly terminals: Terminals,
  ) {
    this.item.name = "Dopbase";
    this.subscriptions.push(
      session.onDidChange(() => this.render()),
      terminals.onDidChange(() => this.render()),
      vscode.window.onDidChangeActiveTextEditor(() => this.render()),
    );
    this.render();
  }

  render(): void {
    const item = this.item;
    item.backgroundColor = undefined;
    const cli = this.session.cli;
    if (!vscode.workspace.workspaceFolders?.length) {
      item.hide();
      return;
    }
    if (cli.kind === "locating") {
      this.set("$(sync~spin) Dopbase", "Looking for the dopbase CLI…", "dopbase.showLog");
      return;
    }
    if (cli.kind === "missing") {
      this.set("$(warning) Dopbase: install the CLI", "The dopbase CLI isn't installed. Click to see how.", "dopbase.installCli");
      item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      return;
    }
    if (cli.kind === "too-old") {
      this.set(
        `$(warning) Dopbase ${cli.version}: update`,
        `This extension needs dopbase 0.2.5 or later. You have ${cli.version} at ${cli.path}.`,
        "dopbase.installCli",
      );
      item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      return;
    }

    const folder = this.session.activeFolder();
    const view = folder && this.session.view(folder);
    if (!view) {
      this.set("$(sync~spin) Dopbase", "Reading Dopbase status…", "dopbase.refresh");
      return;
    }
    if (view.error && !view.status) {
      this.set("$(error) Dopbase", `Couldn't read Dopbase status: ${view.error.message}`, "dopbase.showLog");
      item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
      return;
    }
    const status = view.status!;
    if (view.error?.needsTrust) {
      this.set(
        "$(shield) Dopbase: confirm server",
        `The project file names ${status.server}. Confirm it in a terminal before the CLI sends your credentials there.`,
        "dopbase.confirmServer",
      );
      item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      return;
    }
    if (view.access.kind === "signed-out") {
      this.set("$(account) Dopbase: sign in", `Not signed in to ${status.server}. Click to sign in.`, "dopbase.signIn");
      return;
    }
    if (view.access.kind === "refused" && view.access.reason === "unverified") {
      this.set(
        "$(cloud-offline) Dopbase: offline",
        `Can't reach ${status.server} to confirm your token is a personal one. Click to try again.`,
        "dopbase.refresh",
      );
      return;
    }
    if (view.access.kind === "refused") {
      const reasons: Record<string, string> = {
        runner: "signed in with a runner token",
        "ai-agent": "signed in with an AI agent token",
      };
      const reason = reasons[view.access.reason] ?? "signed in with a credential it doesn't recognize";
      this.set(
        "$(error) Dopbase: sign in as yourself",
        `The dopbase CLI is ${reason}. The extension works with your login or your own personal token.`,
        "dopbase.signIn",
      );
      item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
      return;
    }
    if (view.offline) {
      this.renderOffline(view);
      return;
    }
    if (!view.environment) {
      this.set("$(key) Dopbase: pick environment", `Signed in to ${status.server}. No environment chosen yet.`, "dopbase.pickEnvironment");
      return;
    }

    const lock = view.record?.protected ? " $(lock)" : "";
    const offline = view.reachable ? "" : " $(cloud-offline)";
    const stale = this.terminals.staleCount(view.folder, view.environment);
    const staleText = stale ? ` $(sync) ${stale}` : "";
    // Spins while the view is being re-read, so a slow server reads as busy.
    const icon = this.session.refreshing(view.folder) ? "$(sync~spin)" : "$(key)";
    item.text = `${icon} ${view.environment}${lock}${offline}${staleText}`;
    item.command = "dopbase.pickEnvironment";
    item.tooltip = this.tooltip(view, stale);
    item.show();
  }

  /** Can't reach the server: says since when the names are, and when it tries again. Click tries now. */
  private renderOffline(view: FolderView): void {
    const icon = this.session.refreshing(view.folder) ? "$(sync~spin)" : "$(cloud-offline)";
    const asOf = shownAsOf(view);
    const next = this.session.reconnectAt;
    const lines = [
      `**Can't reach ${view.status!.server}**`,
      view.offline!.message,
      asOf ? `Showing what was read at ${clock(asOf)}.` : "",
      next ? `Trying again at ${clock(next, true)}.` : "Trying again when this window has focus.",
      "Click to try now.",
    ];
    this.item.text = `${icon} ${view.environment ?? "Dopbase"}: offline`;
    this.item.tooltip = new vscode.MarkdownString(lines.filter(Boolean).join("\n\n"));
    this.item.command = "dopbase.refresh";
    this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    this.item.show();
  }

  private tooltip(view: FolderView, stale: number): vscode.MarkdownString {
    const status = view.status!;
    const who =
      view.access.kind === "allowed" && view.access.credential === "personal-token"
        ? "your personal token"
        : (status.email ?? "your login");
    const lines = [
      `**Dopbase** · ${view.environment}${view.record?.protected ? " (protected)" : ""}`,
      `Environment from ${view.environmentSource ?? "the CLI"}`,
      `Server ${status.server} (${status.server_status})${status.server_source === "project" ? ", from the project file" : ""}`,
      `Signed in with ${who}`,
      view.keys ? `${view.keys.size} secret${view.keys.size === 1 ? "" : "s"}` : view.keysError ? `Couldn't list secrets: ${view.keysError.message}` : "",
      stale ? `${stale} open terminal${stale === 1 ? "" : "s"} still use${stale === 1 ? "s" : ""} another environment. [Reopen them](command:dopbase.restartTerminals)` : "",
      "Click to pick another environment.",
    ];
    const md = new vscode.MarkdownString(lines.filter(Boolean).join("\n\n"));
    md.isTrusted = { enabledCommands: ["dopbase.restartTerminals"] };
    return md;
  }

  private set(text: string, tooltip: string, command: string): void {
    this.item.text = text;
    this.item.tooltip = tooltip;
    this.item.command = command;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}
