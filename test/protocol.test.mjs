import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  clientPattern,
  parseClient,
  parseSignal,
  secretsEqual,
  signalAllowed,
  tokenPattern,
} from "../src/protocol.js";

// The Worker runtime exposes Web Crypto as a global; Node's test-runner
// subprocess does not always, so make secretsEqual's crypto reference resolve.
globalThis.crypto ??= webcrypto;

// A 43-character base64url string is what the client derives from a room name
// via base64url(SHA-256(name)); the Worker validates that shape.
const ROOM = "A".repeat(43);

function clientUrl(params) {
  const url = new URL(`https://relay.example/room/${ROOM}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

test("tokenPattern matches a 43-char base64url room id", () => {
  assert.ok(tokenPattern.test(ROOM));
  assert.ok(!tokenPattern.test("too-short"));
  assert.ok(!tokenPattern.test("A".repeat(44)));
});

test("clientPattern matches role-prefixed ids only", () => {
  assert.ok(clientPattern.test("publisher-abcdef012345"));
  assert.ok(clientPattern.test("listener-abcdef012345"));
  assert.ok(!clientPattern.test("guest-abcdef012345"));
  assert.ok(!clientPattern.test("publisher-short"));
});

test("parseClient requires a valid role and client id", () => {
  assert.equal(parseClient(clientUrl({ role: "guest", clientId: "listener-abcdef012345" })), null);
  assert.equal(parseClient(clientUrl({ role: "listener", clientId: "nope" })), null);
});

test("parseClient requires a known mode for publishers", () => {
  assert.equal(parseClient(clientUrl({ role: "publisher", clientId: "publisher-abcdef012345" })), null);
  assert.deepEqual(
    parseClient(clientUrl({ role: "publisher", clientId: "publisher-abcdef012345", mode: "opus" })),
    { role: "publisher", clientId: "publisher-abcdef012345", mode: "opus" },
  );
  assert.deepEqual(
    parseClient(clientUrl({ role: "publisher", clientId: "publisher-abcdef012345", mode: "pcm16" })),
    { role: "publisher", clientId: "publisher-abcdef012345", mode: "pcm16" },
  );
});

test("parseClient ignores mode for listeners", () => {
  assert.deepEqual(
    parseClient(clientUrl({ role: "listener", clientId: "listener-abcdef012345", mode: "opus" })),
    { role: "listener", clientId: "listener-abcdef012345", mode: null },
  );
});

test("parseSignal accepts only known signal types with a payload", () => {
  assert.equal(parseSignal(JSON.stringify({ type: "chat", to: "listener-abcdef012345", payload: {} })), null);
  assert.equal(parseSignal(JSON.stringify({ type: "offer", to: "bad", payload: {} })), null);
  assert.equal(parseSignal(JSON.stringify({ type: "offer", to: "listener-abcdef012345", payload: null })), null);
  assert.deepEqual(
    parseSignal(JSON.stringify({ type: "offer", to: "listener-abcdef012345", payload: { sdp: "x" } })),
    { type: "offer", to: "listener-abcdef012345", payload: { sdp: "x" } },
  );
});

test("signalAllowed enforces publisher/listener direction", () => {
  assert.ok(signalAllowed("publisher", "listener", "offer"));
  assert.ok(!signalAllowed("listener", "publisher", "offer"));
  assert.ok(signalAllowed("listener", "publisher", "answer"));
  assert.ok(!signalAllowed("publisher", "listener", "answer"));
  assert.ok(signalAllowed("publisher", "listener", "candidate"));
  assert.ok(!signalAllowed("listener", "listener", "candidate"));
});

test("secretsEqual is true only for identical secrets", async () => {
  assert.equal(await secretsEqual("hunter2", "hunter2"), true);
  assert.equal(await secretsEqual("hunter2", "hunter3"), false);
  assert.equal(await secretsEqual("set", ""), false);
});
