import { describe, expect, it } from "vitest";
import { cmdCommandLine, isEnvironmentRef, isSecretKey } from "../../src/core/names";

describe("isEnvironmentRef", () => {
  it("accepts project/environment, a bare name and an env id", () => {
    expect(["storefront/development", "staging", "env_023424", "billing-api/qa-2"].map(isEnvironmentRef)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it("rejects a value the CLI would read as a flag", () => {
    expect(["--insecure", "-v", "storefront/--json"].map(isEnvironmentRef)).toEqual([false, false, false]);
  });

  it("rejects paths, spaces and markup", () => {
    expect(["a/b/c", "a b", "dev`", "dev)", ""].map(isEnvironmentRef)).toEqual([false, false, false, false, false]);
  });
});

describe("isSecretKey", () => {
  it("accepts environment variable names and rejects the rest", () => {
    expect(["DATABASE_URL", "_private", "key2", "2KEY", "--reveal", "A-B"].map(isSecretKey)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("cmdCommandLine", () => {
  it("quotes a shim path with a space so cmd.exe runs it as one file", () => {
    expect(cmdCommandLine("C:\\Users\\First Last\\AppData\\Roaming\\npm\\dopbase.cmd", ["--json", "status"])).toBe(
      '"C:\\Users\\First Last\\AppData\\Roaming\\npm\\dopbase.cmd" "--json" "status"',
    );
  });
});
