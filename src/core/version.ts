/**
 * 0.2.5 is the first release with project files, personal-token login and
 * the `identity` field in `status --json`, which the sign-in rules read.
 */
export const MIN_CLI_VERSION = "0.2.5";

/** The first `x.y.z` in `dopbase --version` output, which prints `v0.2.5`. */
export function parseVersion(output: string): string | undefined {
  return output.match(/(\d+)\.(\d+)\.(\d+)/)?.[0];
}

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export function isSupported(version: string): boolean {
  return compareVersions(version, MIN_CLI_VERSION) >= 0;
}
