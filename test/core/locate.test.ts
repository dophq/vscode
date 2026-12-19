import { describe, expect, it } from "vitest";
import { binaryCandidates } from "../../src/core/locate";
import { isSupported, parseVersion } from "../../src/core/version";
import { relativeTime } from "../../src/core/time";

describe("binaryCandidates", () => {
  it("checks the setting first, then PATH, then the installer's folder", () => {
    const list = binaryCandidates({
      platform: "darwin",
      env: { PATH: "/usr/bin" },
      home: "/Users/dev",
      configured: "/opt/tools/dopbase",
    });
    expect(list.slice(0, 3)).toEqual(["/opt/tools/dopbase", "/usr/bin/dopbase", "/Users/dev/.local/bin/dopbase"]);
  });

  // A Dock-started VS Code has no ~/.local/bin on PATH.
  it("finds the install script's folder when PATH misses it", () => {
    const list = binaryCandidates({ platform: "linux", env: { PATH: "/usr/bin:/bin" }, home: "/home/dev", configured: "" });
    expect(list).toContain("/home/dev/.local/bin/dopbase");
  });

  it("looks for the exe and the npm shim on Windows", () => {
    const list = binaryCandidates({
      platform: "win32",
      env: { Path: "", LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local", APPDATA: "C:\\Users\\dev\\AppData\\Roaming" },
      home: "C:\\Users\\dev",
      configured: "",
    });
    expect(list).toEqual([
      "C:\\Users\\dev\\AppData\\Local\\Programs\\Dopbase\\dopbase.exe",
      "C:\\Users\\dev\\AppData\\Local\\Programs\\Dopbase\\dopbase.cmd",
      "C:\\Users\\dev\\AppData\\Roaming\\npm\\dopbase.exe",
      "C:\\Users\\dev\\AppData\\Roaming\\npm\\dopbase.cmd",
    ]);
  });

  it("lists a folder only once", () => {
    const list = binaryCandidates({ platform: "linux", env: { PATH: "/usr/local/bin:/usr/local/bin" }, home: "/home/dev", configured: "" });
    expect(list.filter((p) => p === "/usr/local/bin/dopbase")).toHaveLength(1);
  });
});

describe("version check", () => {
  it("reads the version from dopbase --version", () => {
    expect(parseVersion("dopbase v0.2.5\n")).toBe("0.2.5");
  });

  it("accepts 0.2.5 and later and refuses older", () => {
    expect(["0.2.4", "0.2.5", "0.10.0", "1.0.0"].map(isSupported)).toEqual([false, true, true, true]);
  });
});

describe("relativeTime", () => {
  it("says how long ago a secret changed", () => {
    expect(relativeTime("2026-12-16T12:00:00Z", new Date("2026-12-19T12:00:00Z"))).toBe("3 days ago");
  });

  it("says just now for under a minute", () => {
    expect(relativeTime("2026-12-19T11:59:40Z", new Date("2026-12-19T12:00:00Z"))).toBe("just now");
  });
});
