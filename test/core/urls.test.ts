import { describe, expect, it } from "vitest";
import { adminSecretsUrl, isReleaseUrl } from "../../src/core/urls";

describe("adminSecretsUrl", () => {
  it("links to the environment's secrets page", () => {
    expect(adminSecretsUrl("https://secrets.example.com/", "shop", "dev")).toBe("https://secrets.example.com/projects/shop/dev/secrets");
  });

  it("encodes names that need it", () => {
    expect(adminSecretsUrl("http://localhost:8840", "my shop", "dev#1")).toBe("http://localhost:8840/projects/my%20shop/dev%231/secrets");
  });

  it("refuses a server address that isn't http or https", () => {
    expect([adminSecretsUrl("file:///etc", "a", "b"), adminSecretsUrl("not a url", "a", "b")]).toEqual([undefined, undefined]);
  });
});

describe("isReleaseUrl", () => {
  it("only accepts the dopbase release pages", () => {
    expect([
      isReleaseUrl("https://github.com/dophq/dopbase/releases/tag/0.2.6"),
      isReleaseUrl("https://github.com/someone/else/releases/tag/1"),
      isReleaseUrl("http://github.com/dophq/dopbase/releases/tag/0.2.6"),
    ]).toEqual([true, false, false]);
  });
});
