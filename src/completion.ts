import * as vscode from "vscode";
import { isDotenvFile, nameEditBefore } from "./core/envRefs";
import { usesDopbase, type Session } from "./session";

/**
 * Completes stored key names after `process.env.`, `os.environ["` and the
 * other accessors. Items carry names and versions only, never values, so
 * nothing secret shows up in the suggestion list.
 */
export class SecretCompletion implements vscode.CompletionItemProvider {
  constructor(private readonly session: Session) {}

  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
    if (isDotenvFile(document.fileName)) return undefined;
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const view = folder && this.session.view(folder);
    if (!view?.keys || view.access.kind !== "allowed" || !usesDopbase(view)) return undefined;

    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    const edit = nameEditBefore(prefix);
    if (!edit) return undefined;
    const range = new vscode.Range(position.line, edit.start, position.line, position.character);

    return [...view.keys.values()].map((meta) => {
      const item = new vscode.CompletionItem(meta.key, vscode.CompletionItemKind.Constant);
      item.detail = `Dopbase · ${view.environment}`;
      item.documentation = `Version ${meta.version}`;
      item.range = range;
      item.filterText = edit.lead + meta.key;
      item.insertText = edit.lead + meta.key;
      item.sortText = `0${meta.key}`;
      return item;
    });
  }
}
