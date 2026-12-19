import * as path from "node:path";

export interface LocateInput {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  /** The `dopbase.path` setting, empty when unset. */
  configured: string;
}

/**
 * Where to look for the binary, in order. VS Code started from the macOS
 * Dock or a Linux desktop menu doesn't get the login shell's PATH, so the
 * folders the installers write to are checked even when PATH misses them.
 */
export function binaryCandidates(input: LocateInput): string[] {
  const windows = input.platform === "win32";
  const join = windows ? path.win32.join : path.posix.join;
  const names = windows ? ["dopbase.exe", "dopbase.cmd"] : ["dopbase"];
  const pathValue = input.env.PATH ?? input.env.Path ?? "";
  const pathDirs = pathValue.split(windows ? ";" : ":").filter(Boolean);

  const installDirs = windows
    ? [
        input.env.LOCALAPPDATA && join(input.env.LOCALAPPDATA, "Programs", "Dopbase"),
        input.env.APPDATA && join(input.env.APPDATA, "npm"),
      ]
    : [
        join(input.home, ".local", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        join(input.home, ".npm-global", "bin"),
        join(input.home, ".bun", "bin"),
        input.env.NVM_BIN,
      ];

  const seen = new Set<string>();
  const out: string[] = [];
  const add = (candidate: string) => {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
  };
  if (input.configured.trim()) add(input.configured.trim());
  for (const dir of [...pathDirs, ...installDirs]) {
    if (!dir) continue;
    for (const name of names) add(join(dir, name));
  }
  return out;
}
