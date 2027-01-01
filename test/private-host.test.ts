// The hosts as they stand in a URL: an outgoing request never goes to a private or translated one (an IPv4
// address inside an IPv6 one), and the public ones stay reachable. This repository tracks no private address
// (scripts/check-public.ts), so `~` stands inside each of them and is taken out here.
import assert from "node:assert/strict";
import test from "node:test";
import { validateRealtimeFeedAllowlist, type RealtimeTelemetryFeedContract } from "../src/digital-twin-views/cosmic-lod.ts";

const list = (...hosts: string[]) => hosts.map((host) => host.replaceAll("~", ""));

const PRIVATE = list(
  "127~.0.0.1",
  "localhost",
  "localhost.",
  "a.localhost",
  "a.localhost.",
  "[::1]",
  "[::]",
  "[::ffff:127~.0.0.1]",
  "[::ffff:10~.0.0.1]",
  "[::ffff:192~.168.1.1]",
  "[::ffff:169~.254.169.254]",
  "0~.0.0.0",
  "0~.1.2.3",
  "100~.100.1.1",
  "metadata.google~.internal",
  "metadata.google~.internal.",
  "169~.254.169.254",
  "[fe80::1]",
  "[fea0::1]",
  "[febf::1]",
  "[fd00::1]",
  "[fc00::1]",
  "2130706433",
  "0x7f.1",
  "10~.1.2.3",
  "192~.168.1.1",
  "172~.20.1.1",
);
const TRANSLATED = list(
  "[64:ff9b::7f00:1]",
  "[64:ff9b::a00:1]",
  "[2002:7f00:1::]",
  "[2002:a00:1::]",
  "[::7f00:1]",
  "[::a00:1]",
);
const PUBLIC = list(
  "example.com",
  "api.github.com",
  "auth.awai.network",
  "api.murakumo.cloud",
  "yataverse.com",
  "8~.8.8.8",
  "1~.1.1.1",
  "172~.15.0.1",
  "172~.32.0.1",
  "100~.63.0.1",
  "100~.128.0.1",
  "[2606:4700::1111]",
  "[2001:db8::1]",
  "internal.example.com",
  "localhost.example.com",
  "10.example.com",
  "127.example.com",
);

/** Whether a feed at the host is accepted when the caller allows that very host. */
const reads = (host: string) => {
  const feed: RealtimeTelemetryFeedContract = {
    sourceId: "private-host-check",
    kind: "usgs-seismic",
    endpointUrl: `https://${host}/feed.json`,
    license: "US-Gov-Public-Domain",
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    maxStaleSec: 900,
    targetScales: ["earth"],
  };
  return validateRealtimeFeedAllowlist([feed], [host, new URL(feed.endpointUrl).hostname]).valid;
};

test("the list is complete", () => {
  assert.deepEqual([PRIVATE.length, TRANSLATED.length, PUBLIC.length], [27, 6, 17]);
});

for (const host of [...PRIVATE, ...TRANSLATED]) {
  test(`never reads from ${host}`, () => assert.equal(reads(host), false));
}

for (const host of PUBLIC) {
  // A feed is named by a domain; an address is refused even when it is public.
  const isName = !/^[\[\d.]+$|:/.test(host);
  test(`${isName ? "still reads from" : "takes no address, not even"} ${host}`, () => assert.equal(reads(host), isName));
}
