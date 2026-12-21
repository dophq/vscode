import * as vscode from "vscode";
import { isDotenvFile, refAt } from "./core/envRefs";
import { relativeTime } from "./core/time";
import { asCliError, isProtected, usesDopbase, type FolderView, type Session } from "./session";

export interface SecretArgs {
  folder: string;
  environment: string;
  key: string;
}

/**
 * Hover on a variable the code reads. It shows whether the environment has
 * it, and when:
 * - signed in with a personal token, in an environment that isn't
 *   protected, with `dopbase.hover.showValues` on: the value itself;
 * - signed in with a login: a Reveal link, because the CLI asks for the
 *   password on every reveal and that can only happen in a terminal;
 * - in a protected environment: a Reveal link, whatever the sign-in.
 */
export class SecretHover implements vscode.HoverProvider {
  constructor(private readonly session: Session) {}

  async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder) return undefined;
    const view = this.session.view(folder);
    if (!view || view.access.kind !== "allowed" || !view.environment || !view.keys || !usesDopbase(view)) return undefined;

    const line = document.lineAt(position.line).text;
    const ref = refAt(line, position.character, isDotenvFile(document.fileName));
    if (!ref) return undefined;
    const range = new vscode.Range(position.line, ref.start, position.line, ref.end);
    const args: SecretArgs = { folder: folder.uri.toString(), environment: view.environment, key: ref.key };
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = {
      enabledCommands: ["dopbase.revealSecret", "dopbase.addSecret", "dopbase.generateSecret", "dopbase.secretHistory", "dopbase.pickEnvironment"],
    };

    const meta = view.keys.get(ref.key);
    if (!meta) {
      md.appendMarkdown(`**${ref.key}** · Unknown value\n\n`);
      md.appendMarkdown(`Not stored in \`${view.environment}\`.\n\n`);
      md.appendMarkdown(
        `[Add to Dopbase](${link("dopbase.addSecret", args)}) · [Generate a value](${link("dopbase.generateSecret", args)}) · [Pick another environment](command:dopbase.pickEnvironment)`,
      );
      return new vscode.Hover(md, range);
    }

    md.appendMarkdown(`**${ref.key}** · \`${view.environment}\`${view.record?.protected ? " $(lock)" : ""}\n\n`);
    md.appendMarkdown(`Version ${meta.version} · changed ${relativeTime(meta.updatedAt)} · [History](${link("dopbase.secretHistory", args)})\n\n`);
    md.appendMarkdown(await this.valuePart(view, args));
    return new vscode.Hover(md, range);
  }

  private async valuePart(view: FolderView, args: SecretArgs): Promise<string> {
    const reveal = `[Reveal value](${link("dopbase.revealSecret", args)})`;
    const showValues = vscode.workspace.getConfiguration("dopbase").get<boolean>("hover.showValues", true);
    const token = view.access.kind === "allowed" && view.access.credential === "personal-token";
    if (isProtected(view)) return `${reveal} · protected environments show values only when you ask`;
    if (!token) return `${reveal} · asks for your password in a terminal`;
    if (!showValues) return `${reveal} · values on hover are turned off`;
    try {
      const value = await this.session.revealValue(view.folder, args.environment, args.key);
      return codeBlock(value);
    } catch (error) {
      const cliError = asCliError(error);
      return cliError.forbidden
        ? "Your token can see names here, not values."
        : `Couldn't read the value: ${escapeMarkdown(cliError.message)}`;
    }
  }
}

export function link(command: string, args: SecretArgs): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify([args]))}`;
}

function codeBlock(value: string): string {
  const fence = "`".repeat(Math.max(3, longestRun(value, "`") + 1));
  return `${fence}text\n${value}\n${fence}`;
}

function longestRun(text: string, char: string): number {
  let best = 0;
  let run = 0;
  for (const c of text) {
    run = c === char ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
}
