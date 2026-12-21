import * as vscode from "vscode";
import { credentialKey } from "./core/identity";
import { unusedKeys } from "./core/keys";
import { relativeTime } from "./core/time";
import { clock } from "./progress";
import { asCliError, envLabel, shownAsOf, type EnvironmentRecord, type SecretMeta, type Session } from "./session";
import type { KeyUsage } from "./usage";

interface ProjectNode {
  type: "project";
  name: string;
  records: EnvironmentRecord[];
  current: boolean;
}

/** Carries `folder` and `environment`, so menu commands get the same arguments as a hover link. */
interface EnvNode {
  type: "env";
  folder: string;
  environment: string;
  record: EnvironmentRecord;
  current: boolean;
}

interface KeyNode {
  type: "key";
  folder: string;
  environment: string;
  key: string;
  meta: SecretMeta;
  protected: boolean;
  unused: boolean;
}

interface MessageNode {
  type: "message";
  text: string;
  icon: string;
  command?: vscode.Command;
  tooltip?: string;
}

type Node = ProjectNode | EnvNode | KeyNode | MessageNode;

/**
 * The Secrets view: projects, their environments and each environment's
 * key names, for the active folder's server and sign-in. It never holds a
 * value; reveal, set and the rest go through the same commands as hover.
 */
export class SecretsTree implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  static readonly viewId = "dopbase.secrets";
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  /** Key lists of environments other than the folder's own (the session has that one), by folder and environment. */
  private readonly lists = new Map<string, Promise<SecretMeta[]>>();
  /** The last list each environment returned, shown while the server can't be reached. */
  private readonly lastLists = new Map<string, { metas: SecretMeta[]; at: number }>();
  /** The server and credential the lists belong to; another sign-in or server drops them. */
  private account?: string;
  private readonly subscriptions: vscode.Disposable[] = [];
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly session: Session,
    private readonly usage: KeyUsage,
  ) {
    this.subscriptions.push(
      session.onDidChange(() => this.schedule()),
      session.onDidStartRefresh((load) => vscode.window.withProgress({ location: { viewId: SecretsTree.viewId } }, () => load)),
      // Only a write changes another environment's keys, so cached lists stay
      // across redraws (a tab switch, a refresh) and only the written one goes.
      session.onDidChangeKeys(({ environment, keys }) => {
        for (const id of this.lists.keys()) {
          if (!id.endsWith(`|${environment}`)) continue;
          if (keys) {
            this.lists.set(id, Promise.resolve(keys));
            this.lastLists.set(id, { metas: keys, at: Date.now() });
          } else {
            this.lists.delete(id);
          }
        }
        this.schedule();
      }),
      usage.onDidChange(() => this.schedule()),
      vscode.window.onDidChangeActiveTextEditor(() => this.schedule()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("dopbase.tree")) this.schedule();
      }),
    );
  }

  /** Session events come in bursts during a refresh; redraw once after them. */
  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.changed.fire(undefined), 250);
  }

  /** The Refresh command: drops every cached key list and redraws. */
  refresh(): void {
    clearTimeout(this.timer);
    this.lists.clear();
    this.changed.fire(undefined);
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.type) {
      case "project": {
        const item = new vscode.TreeItem(node.name, node.current ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
        item.iconPath = new vscode.ThemeIcon("repo");
        item.description = `${node.records.length} environment${node.records.length === 1 ? "" : "s"}`;
        item.contextValue = "dopbaseProject";
        return item;
      }
      case "env": {
        const { record } = node;
        const item = new vscode.TreeItem(record.name, node.current ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `env:${node.folder}:${record.id}`;
        item.iconPath = new vscode.ThemeIcon(record.protected ? "lock" : "layers", node.current ? new vscode.ThemeColor("charts.green") : undefined);
        item.description = [node.current ? "this window" : undefined, record.protected ? "protected" : undefined, `${record.secretCount}`]
          .filter(Boolean)
          .join(" · ");
        item.tooltip = `${envLabel(record)}${record.protected ? " (protected)" : ""}\n${record.secretCount} secret${record.secretCount === 1 ? "" : "s"}${node.current ? "\nThis window uses it" : ""}`;
        item.contextValue = `dopbaseEnv${node.current ? ".current" : ""}`;
        return item;
      }
      case "key": {
        const item = new vscode.TreeItem(node.key, vscode.TreeItemCollapsibleState.None);
        item.id = `key:${node.folder}:${node.environment}:${node.key}`;
        item.iconPath = new vscode.ThemeIcon("key", node.unused ? new vscode.ThemeColor("disabledForeground") : undefined);
        item.description = `v${node.meta.version} · ${relativeTime(node.meta.updatedAt)}${node.unused ? " · not read in code" : ""}`;
        const tooltip = new vscode.MarkdownString(
          [
            `**${node.key}** · \`${node.environment}\``,
            `Version ${node.meta.version}, changed ${relativeTime(node.meta.updatedAt)}, created ${relativeTime(node.meta.createdAt)}`,
            node.unused ? "No code in this folder reads it. A script or library outside the folder still might." : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
        item.tooltip = tooltip;
        item.contextValue = "dopbaseKey";
        return item;
      }
      case "message": {
        const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.command = node.command;
        item.tooltip = node.tooltip;
        return item;
      }
    }
  }

  async getChildren(node?: Node): Promise<Node[]> {
    const folder = this.session.activeFolder();
    const view = folder && this.session.view(folder);
    // Empty means the view's welcome text, which says what to do next.
    if (!folder || !view || view.access.kind !== "allowed" || !view.environments?.length) return [];
    const folderId = folder.uri.toString();
    const account = view.status ? credentialKey(view.status) : undefined;
    if (account !== this.account) {
      this.account = account;
      this.lists.clear();
      this.lastLists.clear();
    }
    const currentRef = view.record ? envLabel(view.record) : undefined;

    if (!node) {
      const byProject = new Map<string, EnvironmentRecord[]>();
      for (const record of view.environments) {
        byProject.set(record.projectName, [...(byProject.get(record.projectName) ?? []), record]);
      }
      const currentProject = view.record?.projectName ?? view.status?.project ?? undefined;
      const projects: Node[] = [...byProject]
        .sort(([a], [b]) => (a === currentProject ? -1 : b === currentProject ? 1 : a.localeCompare(b)))
        .map(([name, records]) => ({ type: "project", name, records, current: name === currentProject }));
      const asOf = shownAsOf(view);
      if (view.offline) {
        projects.unshift({
          type: "message",
          text: asOf ? `Offline · names as of ${clock(asOf)}` : "Offline",
          icon: "cloud-offline",
          tooltip: `${view.offline.message}\nClick to try again.`,
          command: { command: "dopbase.refresh", title: "Try again" },
        });
      }
      if (!view.status?.project_file && !view.picked) {
        projects.unshift({
          type: "message",
          text: "Set up this folder…",
          icon: "gear",
          command: { command: "dopbase.setupProject", title: "Set up this folder" },
        });
      }
      return projects;
    }

    if (node.type === "project") {
      return [...node.records]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((record) => ({ type: "env", folder: folderId, environment: envLabel(record), record, current: envLabel(record) === currentRef }));
    }

    if (node.type === "env") {
      let metas: SecretMeta[];
      let note: Node | undefined;
      const last = this.lastLists.get(`${folderId}|${node.environment}`);
      try {
        if (!(node.current && view.keys) && view.offline && last) {
          // Offline: the server can't answer, so don't make every redraw wait for it.
          throw view.offline;
        }
        metas = node.current && view.keys ? [...view.keys.values()] : await this.list(folder, node.environment);
      } catch (error) {
        const cliError = asCliError(error);
        if (!cliError.connection || !last) return [{ type: "message", text: `Couldn't list secrets: ${cliError.message}`, icon: "error" }];
        metas = last.metas;
        note = { type: "message", text: `Offline · names as of ${clock(last.at)}`, icon: "cloud-offline", tooltip: cliError.message };
      }
      if (!metas.length) {
        return [
          {
            type: "message",
            text: "No secrets yet. Add one…",
            icon: "add",
            command: { command: "dopbase.newSecret", title: "Add secret", arguments: [{ folder: node.folder, environment: node.environment }] },
          },
        ];
      }
      const unused = node.current ? await this.unused(folder, metas) : new Set<string>();
      const keys: Node[] = metas
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((meta) => ({
          type: "key",
          folder: node.folder,
          environment: node.environment,
          key: meta.key,
          meta,
          protected: node.record.protected,
          unused: unused.has(meta.key),
        }));
      return note ? [note, ...keys] : keys;
    }
    return [];
  }

  private list(folder: vscode.WorkspaceFolder, environment: string): Promise<SecretMeta[]> {
    const id = `${folder.uri.toString()}|${environment}`;
    let pending = this.lists.get(id);
    if (!pending) {
      pending = this.session.ready!.json<SecretMeta[]>(["secret", "list", environment], { cwd: folder.uri.fsPath });
      this.lists.set(id, pending);
      pending.then(
        (metas) => this.lastLists.set(id, { metas, at: Date.now() }),
        () => this.lists.delete(id),
      );
    }
    return pending;
  }

  private async unused(folder: vscode.WorkspaceFolder, metas: SecretMeta[]): Promise<Set<string>> {
    if (!vscode.workspace.getConfiguration("dopbase", folder.uri).get<boolean>("tree.markUnused", true)) return new Set();
    const read = await this.usage.read(folder);
    return read ? unusedKeys(metas.map((m) => m.key), read) : new Set();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.changed.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}
