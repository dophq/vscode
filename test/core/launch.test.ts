import { describe, expect, it } from "vitest";
import { shouldWrap, terminalArgs, wrapNodeLaunch, type NodeLaunchConfig } from "../../src/core/launch";

const launch = (fields: Partial<NodeLaunchConfig> = {}): NodeLaunchConfig => ({
  type: "node",
  request: "launch",
  name: "Run app",
  program: "${workspaceFolder}/index.js",
  ...fields,
});

describe("shouldWrap", () => {
  it("wraps a Node launch", () => {
    expect(shouldWrap(launch(), true)).toBe(true);
  });

  it("leaves attach requests alone", () => {
    expect(shouldWrap(launch({ request: "attach" }), true)).toBe(false);
  });

  it("leaves a configuration that opts out alone", () => {
    expect(shouldWrap(launch({ dopbase: false }), true)).toBe(false);
  });

  it("leaves everything alone when the setting is off", () => {
    expect(shouldWrap(launch(), false)).toBe(false);
  });

  it("doesn't wrap a configuration twice", () => {
    const wrapped = wrapNodeLaunch(launch(), "/home/dev/.local/bin/dopbase", "shop/dev");
    expect(shouldWrap(wrapped, true)).toBe(false);
  });
});

describe("wrapNodeLaunch", () => {
  it("runs the configured runtime and its arguments under dopbase run", () => {
    const wrapped = wrapNodeLaunch(launch({ runtimeExecutable: "pnpm", runtimeArgs: ["dev"] }), "/bin/dopbase", "shop/dev");
    expect([wrapped.runtimeExecutable, wrapped.runtimeArgs]).toEqual(["/bin/dopbase", ["run", "shop/dev", "--", "pnpm", "dev"]]);
  });

  it("uses node when no runtime is set", () => {
    expect(wrapNodeLaunch(launch(), "/bin/dopbase", "shop/dev").runtimeArgs).toEqual(["run", "shop/dev", "--", "node"]);
  });
});

describe("terminalArgs", () => {
  it("starts a macOS shell as a login shell", () => {
    expect(terminalArgs("shop/dev", "/bin/zsh", "darwin")).toEqual(["run", "shop/dev", "--", "/bin/zsh", "-l"]);
  });

  it("starts a Linux shell as is", () => {
    expect(terminalArgs("shop/dev", "/bin/bash", "linux")).toEqual(["run", "shop/dev", "--", "/bin/bash"]);
  });

  it("starts PowerShell without its banner", () => {
    expect(terminalArgs("shop/dev", "C:\\Program Files\\PowerShell\\7\\pwsh.exe", "win32")).toEqual([
      "run",
      "shop/dev",
      "--",
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      "-NoLogo",
    ]);
  });
});
