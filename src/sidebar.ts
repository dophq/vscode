import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { clock } from "./progress";
import { shownAsOf, type FolderView, type Session } from "./session";
import type { Terminals } from "./terminals";

/** What the page draws. Built from the session; never holds a value or a credential. */
export interface SidebarState {
  cli: "locating" | "missing" | "too-old" | "ready";
  cliVersion?: string;
  folder?: string;
  multiRoot: boolean;
  loading: boolean;
  server?: string;
  connected?: boolean;
  /** While the server can't be reached: how old the names are and when it tries again. */
  offlineNote?: string;
  serverFromProject?: boolean;
  needsTrust?: boolean;
  error?: string;
  access?: "signed-out" | "login" | "personal-token" | "runner" | "ai-agent" | "unknown" | "unverified";
  who?: string;
  environment?: string;
  environmentSource?: string;
  protected?: boolean;
  secrets?: number;
  stale?: number;
  envOverride?: boolean;
  projectFile?: boolean;
}

/** The commands the page may run. Anything else it posts is ignored. */
const ALLOWED = new Set([
  "dopbase.signIn",
  "dopbase.signOut",
  "dopbase.switchServer",
  "dopbase.pickEnvironment",
  "dopbase.openTerminal",
  "dopbase.restartTerminals",
  "dopbase.installCli",
  "dopbase.getStarted",
  "dopbase.confirmServer",
  "dopbase.refresh",
  "dopbase.showLog",
  "dopbase.setupProject",
  "dopbase.importDotenv",
  "dopbase.compareEnvironments",
]);
const METHODS = new Set(["login", "browser", "token"]);

/**
 * The Dopbase sidebar: who is signed in, to which server, and the
 * environment this window uses, with the next step as a button. Sign-in
 * buttons run the same `dopbase login` terminal as the command, so the
 * page never has a password or token field.
 */
export class SidebarProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = "dopbase.home";
  private view?: vscode.WebviewView;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly session: Session,
    private readonly terminals: Terminals,
  ) {
    this.subscriptions.push(
      session.onDidChange(() => this.post()),
      // The view's own progress bar, while a refresh runs.
      session.onDidStartRefresh((load) => vscode.window.withProgress({ location: { viewId: SidebarProvider.viewId } }, () => load)),
      terminals.onDidChange(() => this.post()),
      vscode.window.onDidChangeActiveTextEditor(() => this.post()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = page(view.webview.cspSource, nonce());
    view.webview.onDidReceiveMessage((message: unknown) => this.receive(message), undefined, this.subscriptions);
    view.onDidChangeVisibility(() => this.post(), undefined, this.subscriptions);
    view.onDidDispose(() => (this.view = undefined), undefined, this.subscriptions);
  }

  private receive(message: unknown): void {
    if (typeof message !== "object" || message === null) return;
    const { type, command, method } = message as { type?: unknown; command?: unknown; method?: unknown };
    if (type === "ready") return this.post();
    if (type !== "run" || typeof command !== "string" || !ALLOWED.has(command)) return;
    const args = command === "dopbase.signIn" && typeof method === "string" && METHODS.has(method) ? [method] : [];
    void vscode.commands.executeCommand(command, ...args);
  }

  private post(): void {
    if (!this.view?.visible) return;
    void this.view.webview.postMessage({ type: "state", state: this.state() });
  }

  state(): SidebarState {
    const cli = this.session.cli;
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    if (cli.kind === "locating") return { cli: "locating", multiRoot, loading: true };
    if (cli.kind === "missing") return { cli: "missing", multiRoot, loading: false };
    if (cli.kind === "too-old") return { cli: "too-old", cliVersion: cli.version, multiRoot, loading: false };

    const base: SidebarState = { cli: "ready", cliVersion: cli.cli.version, multiRoot, loading: false };
    const folder = this.session.activeFolder();
    if (!folder) return base;
    const view = this.session.view(folder);
    if (!view) return { ...base, folder: folder.name, loading: true };
    if (!view.status) return { ...base, folder: folder.name, error: view.error?.message ?? "Couldn't read Dopbase status." };

    const status = view.status;
    const access = view.access.kind === "allowed" ? view.access.credential : view.access.kind === "refused" ? view.access.reason : "signed-out";
    return {
      ...base,
      folder: folder.name,
      server: status.server,
      connected: view.reachable,
      offlineNote: view.reachable ? undefined : offlineNote(view, this.session.reconnectAt),
      serverFromProject: status.server_source === "project",
      needsTrust: Boolean(view.error?.needsTrust),
      access,
      who: access === "login" ? (status.email ?? "your login") : undefined,
      environment: view.environment,
      environmentSource: view.environmentSource,
      protected: Boolean(view.record?.protected),
      secrets: view.keys?.size,
      stale: view.environment ? this.terminals.staleCount(folder, view.environment) : 0,
      envOverride: status.authentication === "environment",
      projectFile: Boolean(status.project_file),
    };
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function offlineNote(view: FolderView, reconnectAt: number | undefined): string | undefined {
  const asOf = shownAsOf(view);
  const parts = [
    asOf ? `Showing what was read at ${clock(asOf)}.` : "",
    reconnectAt ? `Trying again at ${clock(reconnectAt, true)}.` : "",
  ];
  return parts.filter(Boolean).join(" ") || undefined;
}

function nonce(): string {
  return randomBytes(18).toString("base64url");
}

// The page builds its DOM with textContent only, so nothing from the CLI
// (server names, emails, environment names) is ever parsed as HTML.
function page(cspSource: string, n: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${n}'; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${n}">
  body { padding: 12px 14px 20px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: 1.45; }
  h2 { font-size: 1.15em; font-weight: 600; margin: 4px 0 6px; }
  p { margin: 0 0 10px; }
  .muted { color: var(--vscode-descriptionForeground); }
  .small { font-size: 0.92em; }
  .eyebrow { text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.78em; font-weight: 600; color: var(--vscode-descriptionForeground); margin: 18px 0 6px; }
  .who { display: flex; align-items: center; gap: 10px; margin: 2px 0 12px; }
  .avatar { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-weight: 600; flex: none;
    background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .who strong { display: block; word-break: break-all; }
  .card { border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 6px; padding: 10px 12px; margin-bottom: 10px;
    background: var(--vscode-sideBar-background); }
  .row { display: flex; align-items: center; gap: 8px; }
  .row .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--vscode-testing-iconPassed, #3fb950); }
  .dot.off { background: var(--vscode-errorForeground); }
  .env { font-family: var(--vscode-editor-font-family); font-size: 1.05em; font-weight: 600; word-break: break-all; }
  .tag { display: inline-block; font-size: 0.8em; padding: 0 6px; border-radius: 9px; margin-left: 6px; vertical-align: 1px;
    background: var(--vscode-inputValidation-warningBackground, #5f4b0a); color: var(--vscode-foreground); }
  button { display: block; width: 100%; box-sizing: border-box; border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px;
    padding: 6px 10px; margin: 6px 0; font: inherit; cursor: pointer; text-align: center;
    background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button:focus-visible, a:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  a { color: var(--vscode-textLink-foreground); text-decoration: none; cursor: pointer; }
  a:hover { text-decoration: underline; }
  .links { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 14px; font-size: 0.92em; }
  .note { border-left: 2px solid var(--vscode-textBlockQuote-border, var(--vscode-focusBorder)); padding: 2px 0 2px 10px; margin: 12px 0; }
  .warn { color: var(--vscode-editorWarning-foreground); }
  .bad { color: var(--vscode-errorForeground); }
  .version { margin-top: 18px; }
</style>
</head>
<body>
<main id="root" aria-live="polite"><p class="muted">Reading Dopbase status…</p></main>
<script nonce="${n}">
const vscode = acquireVsCodeApi();
const root = document.getElementById("root");
const run = (command, method) => vscode.postMessage({ type: "run", command, method });

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}
const button = (label, command, opts = {}) =>
  el("button", { class: opts.secondary ? "secondary" : undefined, onclick: () => run(command, opts.method) }, label);
const link = (label, command) => el("a", {
  role: "button", tabindex: "0", onclick: () => run(command),
  onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); run(command); } },
}, label);
const host = (url) => { try { return new URL(url).host; } catch { return url; } };

function serverCard(s) {
  return el("div", { class: "card" },
    el("div", { class: "row" },
      el("span", { class: s.connected ? "dot" : "dot off", "aria-hidden": "true" }),
      el("span", { class: "grow", title: s.server }, host(s.server)),
      s.serverFromProject ? null : link("Switch", "dopbase.switchServer")),
    el("div", { class: "muted small" },
      s.connected ? "Connected" : "Can't reach the server",
      s.serverFromProject ? " · set by the project file" : ""),
    s.connected ? null : el("div", { class: "muted small" },
      s.offlineNote ? s.offlineNote + " " : "",
      link("Try again", "dopbase.refresh")));
}

function folderLine(s) {
  return s.multiRoot && s.folder ? el("div", { class: "eyebrow" }, "Folder · " + s.folder) : null;
}

function render(s) {
  const parts = [];
  if (s.cli === "locating") {
    parts.push(el("p", { class: "muted" }, "Looking for the dopbase CLI…"));
  } else if (s.cli === "missing") {
    parts.push(
      el("h2", {}, "Install the dopbase CLI"),
      el("p", { class: "muted" }, "The extension runs the dopbase CLI for everything, and it isn't on this machine yet."),
      button("Install the CLI", "dopbase.installCli"),
      button("Open the Get started guide", "dopbase.getStarted", { secondary: true }));
  } else if (s.cli === "too-old") {
    parts.push(
      el("h2", {}, "Update the dopbase CLI"),
      el("p", { class: "muted" }, "This is dopbase " + s.cliVersion + ". The extension needs 0.2.5 or later."),
      button("Update the CLI", "dopbase.installCli"));
  } else if (!s.folder) {
    parts.push(
      el("h2", {}, "Open a folder"),
      el("p", { class: "muted" }, "Dopbase works per folder. Open one that has a dopbase.json or dopbase.toml, or any folder to pick an environment for it."));
  } else if (s.loading) {
    parts.push(el("p", { class: "muted" }, "Reading Dopbase status…"));
  } else if (s.error) {
    parts.push(
      el("h2", {}, "Couldn't read Dopbase status"),
      el("p", { class: "bad" }, s.error),
      button("Try again", "dopbase.refresh"),
      link("Show log", "dopbase.showLog"));
  } else if (s.needsTrust) {
    parts.push(folderLine(s),
      el("h2", {}, "Confirm this server"),
      el("p", { class: "muted" }, "The project file names " + s.server + ". The CLI asks you to confirm it once before it sends your credentials there."),
      button("Confirm in a terminal", "dopbase.confirmServer"));
  } else if (s.access === "signed-out") {
    parts.push(folderLine(s),
      el("h2", {}, "Sign in to Dopbase"),
      el("p", { class: "muted" }, "Sign in to see this folder's environment and open terminals with its secrets."),
      serverCard(s),
      button("Sign in with email", "dopbase.signIn", { method: "login" }),
      button("Sign in with the browser", "dopbase.signIn", { method: "browser", secondary: true }),
      button("Use a personal token", "dopbase.signIn", { method: "token", secondary: true }),
      el("p", { class: "note muted small" },
        "Sign-in runs dopbase login in a terminal, so your password or token goes straight to the CLI. Runner and AI agent tokens aren't accepted."));
  } else if (s.access === "unverified") {
    parts.push(folderLine(s),
      el("h2", { class: "warn" }, "Can't reach the server"),
      el("p", {}, "Your token is saved, but the server has to confirm it's a personal token before the extension reads anything."),
      serverCard(s),
      button("Try again", "dopbase.refresh"),
      el("div", { class: "links" }, link("Show log", "dopbase.showLog")));
  } else if (s.access !== "login" && s.access !== "personal-token") {
    const what = { runner: "a runner token", "ai-agent": "an AI agent token" }[s.access] || "a credential the extension doesn't recognize";
    parts.push(folderLine(s),
      el("h2", { class: "bad" }, "Sign in as yourself"),
      el("p", {}, "The CLI is signed in with " + what + ". The extension only works with your own login or personal token, so it reads nothing for now."),
      serverCard(s),
      s.envOverride
        ? el("p", { class: "warn small" }, "It comes from DOPBASE_TOKEN in the environment VS Code started from. Unset it and restart VS Code.")
        : button("Sign out", "dopbase.signOut"),
      s.envOverride ? null : button("Sign in as yourself", "dopbase.signIn", { secondary: true }));
  } else {
    const name = s.access === "login" ? s.who : "Personal token";
    parts.push(folderLine(s),
      el("div", { class: "who" },
        el("span", { class: "avatar", "aria-hidden": "true" }, (name || "?").slice(0, 1).toUpperCase()),
        el("div", {},
          el("strong", {}, name),
          el("span", { class: "muted small" }, s.access === "login" ? "Signed in with your login" : "Signed in with your personal token"))),
      serverCard(s),
      el("div", { class: "eyebrow" }, "Environment"));
    if (s.environment) {
      parts.push(el("div", { class: "card" },
        el("div", { class: "env" }, s.environment, s.protected ? el("span", { class: "tag" }, "protected") : null),
        el("div", { class: "muted small" },
          "From " + (s.environmentSource || "the CLI"),
          typeof s.secrets === "number" ? " · " + s.secrets + (s.secrets === 1 ? " secret" : " secrets") : "")),
        button("Open terminal with secrets", "dopbase.openTerminal"),
        button("Pick another environment", "dopbase.pickEnvironment", { secondary: true }));
      if (!s.projectFile) parts.push(el("p", { class: "muted small" },
        "This pick only applies to this window. ",
        link("Set up this folder", "dopbase.setupProject"),
        " to save the project in dopbase.json for everyone."));
      if (s.stale) parts.push(el("p", { class: "warn small" },
        s.stale + (s.stale === 1 ? " terminal is" : " terminals are") + " still on another environment. ",
        link("Reopen", "dopbase.restartTerminals")));
    } else {
      parts.push(
        el("p", { class: "muted" }, "This folder doesn't use Dopbase yet. Set it up to create or choose a project, or pick an environment for this window only."),
        button("Set up this folder", "dopbase.setupProject"),
        button("Pick environment", "dopbase.pickEnvironment", { secondary: true }));
    }
    parts.push(el("div", { class: "links" },
      link("Import a .env file", "dopbase.importDotenv"),
      s.envOverride ? el("span", { class: "muted" }, "Signed in through DOPBASE_TOKEN") : link("Sign out", "dopbase.signOut"),
      link("Show log", "dopbase.showLog")));
  }
  if (s.cliVersion) parts.push(el("p", { class: "version muted small" }, "dopbase " + s.cliVersion));
  root.replaceChildren(...parts.filter(Boolean));
}

root.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("a[role=button]")) { e.preventDefault(); e.target.click(); }
});
// Redrawing an unchanged page would drop keyboard focus and make screen readers read it again.
let shown = "";
window.addEventListener("message", (event) => {
  if (event.data?.type !== "state") return;
  const next = JSON.stringify(event.data.state);
  if (next === shown) return;
  shown = next;
  render(event.data.state);
});
vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
