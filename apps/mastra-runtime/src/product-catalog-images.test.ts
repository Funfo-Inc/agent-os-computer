import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fetchCatalogImage,
  isPublicAddress,
  publicTargetFor,
  sniffCatalogImage,
  type HostResolver,
} from "./product-catalog-images.js";

const resolvesTo =
  (...addresses: string[]): HostResolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

test("only addresses on the public internet pass", () => {
  for (const address of ["8.8.8.8", "133.237.16.1", "1.1.1.1", "2606:4700:4700::1111", "2404:6800:4004:80a::200e"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
  for (const address of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "not-an-address",
    "",
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("::ffff:8.8.8.8"), true);
});

test("a photo address must be plain https on a public host", async () => {
  const pub = resolvesTo("133.237.16.1");
  assert.equal((await publicTargetFor("https://shop.r10s.jp/a.jpg", pub))?.target.address, "133.237.16.1");
  assert.equal((await publicTargetFor("https://shop.r10s.jp:443/a.jpg", pub))?.target.address, "133.237.16.1");
  for (const url of [
    "http://shop.r10s.jp/a.jpg",
    "https://user:pass@shop.r10s.jp/a.jpg",
    "https://shop.r10s.jp:8443/a.jpg",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "ftp://shop.r10s.jp/a.jpg",
    "not a url",
  ]) {
    assert.equal(await publicTargetFor(url, pub), null, url);
  }
});

test("internal hosts are refused, by name or by number", async () => {
  assert.equal(await publicTargetFor("https://internal.example/a.jpg", resolvesTo("10.0.0.5")), null);
  assert.equal(await publicTargetFor("https://metadata.example/a.jpg", resolvesTo("169.254.169.254")), null);
  // One public answer does not excuse an internal one.
  assert.equal(await publicTargetFor("https://mixed.example/a.jpg", resolvesTo("133.237.16.1", "127.0.0.1")), null);
  assert.equal(await publicTargetFor("https://v6.example/a.jpg", resolvesTo("::1")), null);
  assert.equal(await publicTargetFor("https://nothing.example/a.jpg", resolvesTo()), null);
  assert.equal(
    await publicTargetFor("https://broken.example/a.jpg", async () => {
      throw new Error("ENOTFOUND");
    }),
    null,
  );
  const never: HostResolver = async () => {
    throw new Error("a literal address must not be looked up");
  };
  assert.equal(await publicTargetFor("https://127.0.0.1/a.jpg", never), null);
  assert.equal(await publicTargetFor("https://[::1]/a.jpg", never), null);
  assert.equal(await publicTargetFor("https://169.254.169.254/latest/meta-data", never), null);
  assert.equal((await publicTargetFor("https://8.8.8.8/a.jpg", never))?.target.address, "8.8.8.8");
});

test("a refused address is never fetched", async () => {
  assert.equal(await fetchCatalogImage("https://internal.example/a.jpg", { resolve: resolvesTo("10.0.0.5") }), null);
  assert.equal(await fetchCatalogImage("http://shop.r10s.jp/a.jpg", { resolve: resolvesTo("133.237.16.1") }), null);
});

test("an image is what its first bytes say, not what the server calls it", () => {
  assert.equal(sniffCatalogImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), "image/jpeg");
  assert.equal(sniffCatalogImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), "image/png");
  assert.equal(sniffCatalogImage(Buffer.from("GIF89a....")), "image/gif");
  assert.equal(sniffCatalogImage(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")])), "image/webp");
  assert.equal(sniffCatalogImage(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypavif"), Buffer.alloc(4)])), "image/avif");
  assert.equal(sniffCatalogImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), null);
  assert.equal(sniffCatalogImage(Buffer.from("<!doctype html><html>")), null);
  assert.equal(sniffCatalogImage(Buffer.from("%PDF-1.7")), null);
  assert.equal(sniffCatalogImage(Buffer.alloc(0)), null);
});
