import * as vscode from "vscode";
import { findEnvRefs } from "./core/envRefs";

const CODE_FILES = "**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts,vue,svelte,astro,py,go,rs,rb,php,java,kt,cs,c,cc,cpp,h,ex,exs,swift,dart,scala}";
const EXCLUDE =
  "{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/out/**,**/target/**,**/vendor/**,**/.venv/**,**/venv/**,**/__pycache__/**,**/.next/**,**/coverage/**}";
/** Large repos stop here; the hint is then left out rather than guessed from part of the code. */
const MAX_FILES = 5000;
const MAX_BYTES = 512 * 1024;

/**
 * Which variable names the code in a folder reads, with the same accessor
 * table hover and diagnostics use. Read once per folder and again after a
 * save, a new file or a deleted one.
 */
export class KeyUsage implements vscode.Disposable {
  private readonly cache = new Map<string, Promise<ReadonlySet<string> | undefined>>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly subscriptions: vscode.Disposable[] = [];
  private timer?: NodeJS.Timeout;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher(CODE_FILES);
    this.subscriptions.push(
      watcher,
      watcher.onDidCreate(() => this.invalidate()),
      watcher.onDidDelete(() => this.invalidate()),
      vscode.workspace.onDidSaveTextDocument(() => this.invalidate()),
    );
  }

  /** Names read by code in the folder, or undefined when it has too many files to read. */
  read(folder: vscode.WorkspaceFolder): Promise<ReadonlySet<string> | undefined> {
    const id = folder.uri.toString();
    let pending = this.cache.get(id);
    if (!pending) {
      pending = scan(folder);
      this.cache.set(id, pending);
    }
    return pending;
  }

  private invalidate(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.cache.clear();
      this.changed.fire();
    }, 1500);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.changed.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}

async function scan(folder: vscode.WorkspaceFolder): Promise<ReadonlySet<string> | undefined> {
  const files = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, CODE_FILES), EXCLUDE, MAX_FILES + 1);
  if (files.length > MAX_FILES) return undefined;
  const names = new Set<string>();
  const decoder = new TextDecoder();
  for (let i = 0; i < files.length; i += 32) {
    await Promise.all(
      files.slice(i, i + 32).map(async (uri) => {
        try {
          const stat = await vscode.workspace.fs.stat(uri);
          if (stat.size > MAX_BYTES) return;
          const text = decoder.decode(await vscode.workspace.fs.readFile(uri));
          for (const ref of findEnvRefs(text)) names.add(ref.key);
        } catch {
          // A file deleted or unreadable since findFiles listed it reads nothing.
        }
      }),
    );
  }
  return names;
}
