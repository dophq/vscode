import { describe, expect, it } from "vitest";
import { findEnvironment, optedIn, treatAsProtected } from "../../src/core/environment";

const records = [
  { id: "env_1", name: "staging", projectName: "billing-api", protected: false },
  { id: "env_2", name: "staging", projectName: "storefront", protected: true },
];

describe("findEnvironment", () => {
  it("matches project/name and an env id", () => {
    expect(findEnvironment(records, "storefront/staging")?.id).toBe("env_2");
    expect(findEnvironment(records, "env_1")?.id).toBe("env_1");
  });

  it("matches a bare name inside the folder's project, not the first project with that name", () => {
    expect(findEnvironment(records, "staging", "storefront")?.id).toBe("env_2");
  });
});

describe("treatAsProtected", () => {
  it("asks when the environment isn't in the list", () => {
    expect(treatAsProtected(undefined)).toBe(true);
  });

  it("follows the record when there is one", () => {
    expect([treatAsProtected(records[0]), treatAsProtected(records[1])]).toEqual([false, true]);
  });
});

describe("optedIn", () => {
  it("needs a project file or a pick, not just a saved default", () => {
    expect([optedIn("/repo/dopbase.toml", false), optedIn(null, true), optedIn(null, false)]).toEqual([true, true, false]);
  });
});
