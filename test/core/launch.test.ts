import { describe, expect, it } from "vitest";
import {
  shouldWrap,
  shouldWrapPython,
  taskArgs,
  terminalArgs,
  wrapNodeLaunch,
  wrapPythonLaunch,
  type NodeLaunchConfig,
  type PythonLaunchConfig,
} from "../../src/core/launch";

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

const python = (fields: Partial<PythonLaunchConfig> = {}): PythonLaunchConfig => ({
  type: "debugpy",
  request: "launch",
  name: "Run app",
  program: "${workspaceFolder}/app.py",
  python: "/usr/bin/python3",
  ...fields,
});

describe("shouldWrapPython", () => {
  it("wraps a debugpy launch and the older python type", () => {
    expect([shouldWrapPython(python(), true), shouldWrapPython(python({ type: "python" }), true)]).toEqual([true, true]);
  });

  it("leaves attach requests alone", () => {
    expect(shouldWrapPython(python({ request: "attach" }), true)).toBe(false);
  });

  it("leaves a configuration that opts out alone", () => {
    expect(shouldWrapPython(python({ dopbase: false }), true)).toBe(false);
  });

  it("doesn't wrap a configuration twice", () => {
    const wrapped = wrapPythonLaunch(python(), "/home/dev/.local/bin/dopbase", "shop/dev")!;
    expect(shouldWrapPython(wrapped, true)).toBe(false);
  });
});

describe("wrapPythonLaunch", () => {
  it("runs the interpreter under dopbase run", () => {
    expect(wrapPythonLaunch(python(), "/bin/dopbase", "shop/dev")!.python).toEqual(["/bin/dopbase", "run", "shop/dev", "--", "/usr/bin/python3"]);
  });

  it("keeps the real interpreter for debugpy's launcher and adapter", () => {
    const wrapped = wrapPythonLaunch(python(), "/bin/dopbase", "shop/dev")!;
    expect([wrapped.debugLauncherPython, wrapped.debugAdapterPython]).toEqual(["/usr/bin/python3", "/usr/bin/python3"]);
  });

  it("keeps interpreter arguments given as an array", () => {
    const wrapped = wrapPythonLaunch(python({ python: ["/usr/bin/python3", "-X", "dev"] }), "/bin/dopbase", "shop/dev")!;
    expect([wrapped.python, wrapped.debugLauncherPython]).toEqual([
      ["/bin/dopbase", "run", "shop/dev", "--", "/usr/bin/python3", "-X", "dev"],
      "/usr/bin/python3",
    ]);
  });

  it("returns undefined when no interpreter is set yet", () => {
    expect(wrapPythonLaunch(python({ python: undefined }), "/bin/dopbase", "shop/dev")).toBeUndefined();
  });
});

describe("taskArgs", () => {
  it("puts the command and its arguments after dopbase run", () => {
    expect(taskArgs("shop/dev", "npm", ["run", "dev"])).toEqual(["run", "shop/dev", "--", "npm", "run", "dev"]);
  });
});
