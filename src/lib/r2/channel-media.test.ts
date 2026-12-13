import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  channelMediaExtension,
  channelMediaKey,
  channelMediaPath,
  publicChannelMediaPath,
  signChannelMedia,
  verifyChannelMedia,
  type ChannelMediaClaims,
} from "./channel-media";

const SECRET = "test-secret";
const CLAIMS: ChannelMediaClaims = {
  tenantId: "11111111-2222-3333-4444-555555555555",
  period: "2026-08",
  file: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png",
  exp: 2_000_000_000,
};

describe("channelMediaExtension", () => {
  it("maps known mime types and falls back to bin", () => {
    assert.equal(channelMediaExtension("image/png"), "png");
    assert.equal(channelMediaExtension("image/jpeg"), "jpg");
    assert.equal(channelMediaExtension("IMAGE/JPEG; charset=binary"), "jpg");
    assert.equal(channelMediaExtension("application/vnd.ms-excel"), "bin");
  });
});

describe("sign/verify round trip", () => {
  it("accepts an untampered signature before expiry", () => {
    const sig = signChannelMedia(CLAIMS, SECRET);
    assert.deepEqual(verifyChannelMedia(CLAIMS, sig, SECRET, CLAIMS.exp - 10), { ok: true });
  });

  it("rejects after expiry", () => {
    const sig = signChannelMedia(CLAIMS, SECRET);
    assert.deepEqual(verifyChannelMedia(CLAIMS, sig, SECRET, CLAIMS.exp + 1), {
      ok: false,
      reason: "expired",
    });
  });

  it("rejects a signature minted for a different object or secret", () => {
    const sig = signChannelMedia(CLAIMS, SECRET);
    const otherFile = { ...CLAIMS, file: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.pdf" };
    assert.equal(verifyChannelMedia(otherFile, sig, SECRET, CLAIMS.exp - 10).ok, false);
    assert.equal(verifyChannelMedia(CLAIMS, sig, "other-secret", CLAIMS.exp - 10).ok, false);
    assert.equal(verifyChannelMedia(CLAIMS, "not-a-sig", SECRET, CLAIMS.exp - 10).ok, false);
  });
});

describe("paths", () => {
  it("builds key, member path and signed public path over the same object", () => {
    assert.equal(
      channelMediaKey(CLAIMS.tenantId, CLAIMS.period, CLAIMS.file),
      `channel-media/${CLAIMS.tenantId}/${CLAIMS.period}/${CLAIMS.file}`,
    );
    assert.equal(
      channelMediaPath(CLAIMS.tenantId, CLAIMS.period, CLAIMS.file),
      `/api/channel-media/${CLAIMS.tenantId}/${CLAIMS.period}/${CLAIMS.file}`,
    );
    const publicPath = publicChannelMediaPath(CLAIMS, SECRET);
    const url = new URL(`https://example.test${publicPath}`);
    assert.equal(url.pathname, channelMediaPath(CLAIMS.tenantId, CLAIMS.period, CLAIMS.file));
    assert.equal(url.searchParams.get("exp"), String(CLAIMS.exp));
    const sig = url.searchParams.get("sig")!;
    assert.deepEqual(verifyChannelMedia(CLAIMS, sig, SECRET, CLAIMS.exp - 10), { ok: true });
  });
});
