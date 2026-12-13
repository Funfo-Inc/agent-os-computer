import assert from "node:assert/strict";
import { inspect } from "node:util";
import { describe, it } from "node:test";

import {
  describeLarkError,
  isPermanentLarkConnectFailure,
  larkConnectErrorMessage,
  safeErrorForLog,
} from "./lark-connect-error.js";

const SECRET = "the-app-secret-value";
const TOKEN = "t-the-tenant-token";

/** The real shape: a LarkChannelError around an AxiosError that holds the credentials. */
function larkHttpError(status: number, data: unknown = "<HTML>Service Unavailable</HTML>") {
  const axios = Object.assign(new Error(`Request failed with status code ${status}`), {
    name: "AxiosError",
    code: "ERR_BAD_RESPONSE",
    isAxiosError: true,
    config: {
      method: "post",
      url: "https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal?secret=q",
      data: `{"app_id":"cli_x","app_secret":"${SECRET}"}`,
      headers: { Authorization: `Bearer ${TOKEN}` },
    },
    request: { _header: `POST / HTTP/1.1\r\nAuthorization: Bearer ${TOKEN}\r\n` },
    response: { status, statusText: "Service Unavailable", data },
  });
  return Object.assign(new Error("could not resolve bot identity via /open-apis/bot/v3/info"), {
    name: "LarkChannelError",
    code: "not_connected",
    cause: axios,
  });
}

function channelError(code: string, message: string) {
  return Object.assign(new Error(message), { name: "LarkChannelError", code });
}

/** What real Lark does with a bad credential: HTTP 200, so the SDK throws a plain Error. */
function refusedCredentials(tokenError = "failed to get tenant_access_token, code: 10003, msg: invalid param") {
  return Object.assign(channelError("not_connected", "could not resolve bot identity"), {
    cause: new Error(tokenError),
  });
}

describe("describeLarkError", () => {
  it("keeps the cause a person needs: status, method and address", () => {
    const line = describeLarkError(larkHttpError(503));
    assert.match(line, /LarkChannelError not_connected: could not resolve bot identity/);
    assert.match(line, /AxiosError ERR_BAD_RESPONSE: Request failed with status code 503/);
    assert.match(line, /HTTP 503 Service Unavailable from POST https:\/\/open\.larksuite\.com\/.*\/internal/);
  });

  it("never carries the secret, the token, or a query string", () => {
    const line = describeLarkError(larkHttpError(503));
    assert.ok(!line.includes(SECRET));
    assert.ok(!line.includes(TOKEN));
    assert.ok(!line.includes("secret=q"));
  });

  it("guards against the leak this replaces: the raw error does expose them", () => {
    assert.ok(inspect(larkHttpError(503), { depth: 4 }).includes(SECRET));
  });

  it("reports Lark's own code and sentence from a JSON body", () => {
    const line = describeLarkError(larkHttpError(400, { code: 10014, msg: "app secret invalid" }));
    assert.match(line, /lark code 10014: app secret invalid/);
  });

  it("leaves out an edge proxy's HTML page", () => {
    assert.ok(!describeLarkError(larkHttpError(503)).includes("<HTML>"));
  });

  it("describes things that aren't errors", () => {
    assert.equal(describeLarkError("plain text"), "plain text");
    assert.equal(describeLarkError(undefined), "undefined");
  });

  it("stops at a cause cycle", () => {
    const error: Error & { cause?: unknown } = new Error("loop");
    error.cause = error;
    assert.match(describeLarkError(error), /loop/);
  });
});

describe("larkConnectErrorMessage", () => {
  it("adds the status the SDK's message hides", () => {
    assert.equal(
      larkConnectErrorMessage(larkHttpError(503)),
      "could not resolve bot identity via /open-apis/bot/v3/info (HTTP 503)",
    );
  });

  it("prefers Lark's own explanation", () => {
    assert.match(
      larkConnectErrorMessage(larkHttpError(400, { code: 10014, msg: "app secret invalid" })),
      /\(Lark code 10014: app secret invalid\)$/,
    );
  });

  it("passes a message with no HTTP failure through", () => {
    assert.equal(larkConnectErrorMessage(new Error("Incorrect domain name")), "Incorrect domain name");
  });

  it("names the reason when Lark answered HTTP 200 and refused", () => {
    assert.equal(
      larkConnectErrorMessage(refusedCredentials()),
      "could not resolve bot identity (failed to get tenant_access_token, code: 10003, msg: invalid param)",
    );
  });

  it("never carries the secret", () => {
    assert.ok(!larkConnectErrorMessage(larkHttpError(503)).includes(SECRET));
  });
});

describe("isPermanentLarkConnectFailure", () => {
  it("treats server errors and rate limits as temporary", () => {
    for (const status of [408, 425, 429, 500, 502, 503, 504]) {
      assert.equal(isPermanentLarkConnectFailure(larkHttpError(status)), false, String(status));
    }
  });

  it("treats other client errors as permanent", () => {
    for (const status of [400, 401, 403, 404]) {
      assert.equal(isPermanentLarkConnectFailure(larkHttpError(status)), true, String(status));
    }
  });

  it("treats credentials Lark refused as permanent, though no HTTP status says so", () => {
    assert.equal(isPermanentLarkConnectFailure(refusedCredentials()), true);
    assert.equal(
      isPermanentLarkConnectFailure(refusedCredentials("failed to get tenant_access_token, code: 10014, msg: app secret invalid")),
      true,
    );
  });

  it("treats a token failure with any other code as temporary", () => {
    assert.equal(
      isPermanentLarkConnectFailure(refusedCredentials("failed to get tenant_access_token, code: 5000000, msg: internal error")),
      false,
    );
    assert.equal(
      isPermanentLarkConnectFailure(refusedCredentials("failed to get tenant_access_token, code: unknown, msg: no message")),
      false,
    );
  });

  it("follows the channel's own classification", () => {
    for (const code of ["permission_denied", "format_error", "target_revoked", "ssrf_blocked"]) {
      assert.equal(isPermanentLarkConnectFailure(channelError(code, "no")), true, code);
    }
    for (const code of ["not_connected", "rate_limited", "send_timeout", "unknown"]) {
      assert.equal(isPermanentLarkConnectFailure(channelError(code, "not now")), false, code);
    }
  });

  it("treats a failed handshake and network errors as temporary", () => {
    const timedOut = channelError("not_connected", "WebSocket handshake did not complete within 30000ms");
    assert.equal(isPermanentLarkConnectFailure(timedOut), false);
    const network = Object.assign(new Error("connect ECONNRESET"), { code: "ECONNRESET" });
    assert.equal(isPermanentLarkConnectFailure(network), false);
  });

  it("follows the WebSocket client's verdict, except for busy and too many sockets", () => {
    const pull = (detail: string) =>
      channelError("not_connected", `WebSocket connect failed: pullConnectConfig failed: ${detail}`);
    assert.equal(isPermanentLarkConnectFailure(pull("code=1000040351, msg=Incorrect domain name")), true);
    assert.equal(isPermanentLarkConnectFailure(pull("code=514, msg=auth failed")), true);
    assert.equal(isPermanentLarkConnectFailure(pull("code=403, msg=forbidden")), true);
    assert.equal(isPermanentLarkConnectFailure(pull("code=1, msg=system busy")), false);
    assert.equal(isPermanentLarkConnectFailure(pull("code=1000040350, msg=exceed conn limit")), false);
  });

  it("recognises a wrong domain anywhere in the chain", () => {
    assert.equal(isPermanentLarkConnectFailure(new Error("Incorrect domain name")), true);
  });

  it("treats an unknown failure as temporary", () => {
    assert.equal(isPermanentLarkConnectFailure(new Error("something new")), false);
    assert.equal(isPermanentLarkConnectFailure("not even an error"), false);
  });
});

describe("safeErrorForLog", () => {
  it("turns an HTTP client error into the safe line", () => {
    const safe = safeErrorForLog(larkHttpError(503));
    assert.equal(typeof safe, "string");
    assert.ok(!String(safe).includes(SECRET));
  });

  it("catches a bare HTTP client error with no wrapper", () => {
    const safe = safeErrorForLog(larkHttpError(503).cause);
    assert.equal(typeof safe, "string");
    assert.ok(!String(safe).includes(SECRET));
  });

  it("leaves other errors whole, stack included", () => {
    const error = new Error("a bug somewhere else");
    assert.equal(safeErrorForLog(error), error);
  });
});
