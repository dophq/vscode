/** The fields of a `dopbase env list` entry that decide which one is in use. */
export interface EnvironmentLike {
  id: string;
  name: string;
  projectName: string;
  protected: boolean;
}

/**
 * The listed environment that `ref` names. The CLI takes `project/name`, an
 * `env_…` id, or a bare name inside the project the folder resolves to.
 */
export function findEnvironment<T extends EnvironmentLike>(records: T[], ref: string, project?: string | null): T | undefined {
  return records.find(
    (r) => `${r.projectName}/${r.name}` === ref || r.id === ref || (!ref.includes("/") && r.name === ref && r.projectName === project),
  );
}

/**
 * Whether to ask before running or showing values. An environment the list
 * doesn't have, or a list that couldn't be read, counts as protected: the
 * cost is one extra confirmation, against using a protected environment
 * without asking.
 */
export function treatAsProtected(record: EnvironmentLike | undefined): boolean {
  return record ? record.protected : true;
}

/**
 * Whether a folder opted into Dopbase: a project file, or an environment
 * picked in this window. A saved default environment alone doesn't count,
 * so F5, hover, completion and missing-key hints leave other repos alone.
 */
export function optedIn(projectFile: string | null | undefined, picked: boolean): boolean {
  return Boolean(projectFile) || picked;
}
