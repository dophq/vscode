import { describe, expect, it } from "vitest";
import { CliError, parseCliJson } from "../../src/core/cliOutput";

// dopbase 0.2.5 prints the failure document on stderr, stdout stays empty.
function failure(stderr: string, exitCode = 1): CliError {
  try {
    parseCliJson("", stderr, exitCode);
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("parseCliJson did not throw");
}

describe("parseCliJson", () => {
  it("returns the document a successful call printed", () => {
    expect(parseCliJson('[{"key":"GREETING","version":1}]', "", 0)).toEqual([{ key: "GREETING", version: 1 }]);
  });

  it("splits the server code off the message", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"AUTHORIZATION_DENIED: Your access to this environment does not allow this."},"success":false}',
    );
    expect([error.serverCode, error.message]).toEqual([
      "AUTHORIZATION_DENIED",
      "Your access to this environment does not allow this.",
    ]);
  });

  it("keeps a message with no server code whole", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"interactive login requires a terminal. Set DOPBASE_TOKEN for automation"},"success":false}',
    );
    expect([error.serverCode, error.message]).toEqual([
      undefined,
      "interactive login requires a terminal. Set DOPBASE_TOKEN for automation",
    ]);
  });

  it("finds the failure document after a warning line on stderr", () => {
    const error = failure(
      'Warning: Plain HTTP does not encrypt traffic to http://127.0.0.1:8941.\n{"error":{"CLI_ERROR":"AUTHORIZATION_DENIED: Your access to this environment does not allow this."},"success":false}',
    );
    expect([error.serverCode, error.message]).toEqual([
      "AUTHORIZATION_DENIED",
      "Your access to this environment does not allow this.",
    ]);
  });

  it("reads the null that secret delete prints on success", () => {
    expect(parseCliJson("null\n", "", 0)).toBeNull();
  });

  it("joins the CLI's two-line message into one line", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"Could not connect to Dopbase at http://localhost:8899.\\nCheck that the server is running."},"success":false}',
    );
    expect(error.message).toBe("Could not connect to Dopbase at http://localhost:8899. Check that the server is running.");
  });

  it("uses stderr when a failed call printed no JSON", () => {
    expect(() => parseCliJson("", "Error: connection refused\nmore", 1)).toThrow("Error: connection refused");
  });
});

// Messages recorded from dopbase 0.2.5.
describe("CliError cases", () => {
  it("knows a call failed because the server couldn't be reached", () => {
    const error = failure('{"error":{"CLI_ERROR":"Could not connect to Dopbase at http://localhost:8899."},"success":false}');
    expect(error.connection).toBe("unreachable");
  });

  it("knows the CLI wants a project file's server confirmed", () => {
    const error = failure(
      `{"error":{"CLI_ERROR":"http://127.0.0.1:8941 isn't trusted yet. Run a dopbase command here in a terminal to trust it, or set DOPBASE_SERVER=http://127.0.0.1:8941"},"success":false}`,
    );
    expect(error.needsTrust).toBe(true);
  });

  it("knows a signed-out call needs a sign-in", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"interactive login requires a terminal. Set DOPBASE_TOKEN for automation"},"success":false}',
    );
    expect(error.needsSignIn).toBe(true);
  });

  it("knows a names-only token can't read values", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"AUTHORIZATION_DENIED: Your access to this environment does not allow this."},"success":false}',
    );
    expect([error.forbidden, error.needsSignIn]).toEqual([true, false]);
  });

  it("knows a password confirmation has to happen in a terminal", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"interactive password confirmation is required for plaintext secret access. Run this in a terminal, or set DOPBASE_TOKEN to a runner or personal token"},"success":false}',
    );
    expect(error.needsTerminal).toBe(true);
  });

  it("knows a command that asks for confirmation needs a terminal", () => {
    const error = failure('{"error":{"CLI_ERROR":"confirmation is required. Pass --yes for non-interactive use"},"success":false}');
    expect(error.needsTerminal).toBe(true);
  });

  it("doesn't send a signed-out call to a terminal", () => {
    const error = failure(
      '{"error":{"CLI_ERROR":"interactive login requires a terminal. Set DOPBASE_TOKEN for automation"},"success":false}',
    );
    expect(error.needsTerminal).toBe(false);
  });
});
