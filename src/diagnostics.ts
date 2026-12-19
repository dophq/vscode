import * as vscode from "vscode";
import { findEnvRefs, isDotenvFile } from "./core/envRefs";
import type { SecretArgs } from "./hover";
import { usesDopbase, type Session } from "./session";

const CODE = "dopbase.missing";

/**
 * Points out variables the code reads that the environment doesn't hold,
 * which is how "a merged branch needs a secret nobody shared" shows up
 * before the app crashes. Information severity: plenty of variables come
 * from the runtime or the shell, and the ignore list can't know them all.
 * Nothing is reported while the key list couldn't be read.
 */
const PROSE = new Set(["markdown", "plaintext", "log", "restructuredtext", "asciidoc"]);

export class MissingKeys implements vscode.Disposable, vscode.CodeActionProvider {
  private readonly collection = vscode.languages.createDiagnosticCollection("dopbase");
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly session: Session) {
    this.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((doc) => this.schedule(doc)),
      vscode.workspace.onDidChangeTextDocument((event) => this.schedule(event.document)),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        clearTimeout(this.timers.get(doc.uri.toString()));
        this.timers.delete(doc.uri.toString());
        this.collection.delete(doc.uri);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("dopbase.diagnostics")) this.checkAll();
      }),
      session.onDidChange(() => this.checkAll()),
      vscode.languages.registerCodeActionsProvider({ scheme: "file" }, this, {
        providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
      }),
    );
    this.checkAll();
  }

  checkAll(): void {
    for (const doc of vscode.workspace.textDocuments) this.check(doc);
  }

  private schedule(doc: vscode.TextDocument): void {
    const id = doc.uri.toString();
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.check(doc);
      }, 400),
    );
  }

  private check(doc: vscode.TextDocument): void {
    // Prose mentions process.env.X in examples; only code gets hints.
    if (doc.uri.scheme !== "file" || PROSE.has(doc.languageId)) {
      this.collection.delete(doc.uri);
      return;
    }
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const view = folder && this.session.view(folder);
    const config = vscode.workspace.getConfiguration("dopbase", doc.uri);
    if (!view?.keys || view.access.kind !== "allowed" || !usesDopbase(view) || !config.get<boolean>("diagnostics.enabled", true)) {
      this.collection.delete(doc.uri);
      return;
    }
    const ignore = new Set(config.get<string[]>("diagnostics.ignore", []));
    const text = doc.getText();
    const diagnostics: vscode.Diagnostic[] = [];
    for (const ref of findEnvRefs(text, isDotenvFile(doc.fileName))) {
      if (view.keys.has(ref.key) || ignore.has(ref.key)) continue;
      const range = new vscode.Range(doc.positionAt(ref.start), doc.positionAt(ref.end));
      const diagnostic = new vscode.Diagnostic(
        range,
        `${ref.key} isn't in Dopbase environment ${view.environment}.`,
        vscode.DiagnosticSeverity.Information,
      );
      diagnostic.source = "Dopbase";
      diagnostic.code = CODE;
      diagnostics.push(diagnostic);
    }
    this.collection.set(doc.uri, diagnostics);
  }

  provideCodeActions(doc: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const view = folder && this.session.view(folder);
    if (!folder || !view?.environment) return [];
    return context.diagnostics
      .filter((d) => d.code === CODE)
      .map((d) => {
        const key = doc.getText(d.range);
        const action = new vscode.CodeAction(`Add ${key} to ${view.environment}`, vscode.CodeActionKind.QuickFix);
        const args: SecretArgs = { folder: folder.uri.toString(), environment: view.environment!, key };
        action.command = { command: "dopbase.addSecret", title: action.title, arguments: [args] };
        action.diagnostics = [d];
        return action;
      });
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.collection.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}
