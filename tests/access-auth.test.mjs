import test from "node:test";
import assert from "node:assert/strict";
import {
  isStaff, staffEmail, trainingEmail, verifyAccessJwt, clearJwksCache,
} from "../worker/auth/staff.mjs";

const TEAM = "iversoncookies.cloudflareaccess.com";
const AUD = "test-aud-tag";
const ENV = {
  OWNER_EMAIL: "owner@example.com",
  STAFF_EMAILS: "employee@example.com, second@example.com",
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
};

const b64url = (bytes) =>
  Buffer.from(bytes).toString("base64url");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { ...jwk, kid: "test-key-1", alg: "RS256", use: "sig" } };
}

async function signJwt(privateKey, claims, header = {}) {
  const head = b64url(JSON.stringify({ alg: "RS256", kid: "test-key-1", typ: "JWT", ...header }));
  const body = b64url(JSON.stringify(claims));
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

const now = Math.floor(Date.now() / 1000);
const claims = (overrides = {}) => ({
  iss: `https://${TEAM}`, aud: AUD, email: "owner@example.com",
  iat: now, exp: now + 3600, ...overrides,
});

function jwksFetch(jwk, counter = { calls: 0 }) {
  return async (url) => {
    counter.calls++;
    assert.equal(url, `https://${TEAM}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  };
}

const accessRequest = (email, token) => new Request("https://example.com/training", {
  headers: {
    ...(email ? { "cf-access-authenticated-user-email": email } : {}),
    ...(token ? { "cf-access-jwt-assertion": token } : {}),
  },
});

test("valid Access JWT authorizes allowlisted owner and staff", async () => {
  clearJwksCache();
  const { pair, jwk } = await makeKeys();
  const counter = { calls: 0 };
  const deps = { fetch: jwksFetch(jwk, counter) };

  const ownerToken = await signJwt(pair.privateKey, claims());
  assert.equal(
    await staffEmail(accessRequest("owner@example.com", ownerToken), ENV, deps),
    "owner@example.com",
  );
  const staffToken = await signJwt(pair.privateKey,
    claims({ email: "employee@example.com" }));
  assert.equal(
    await isStaff(accessRequest("employee@example.com", staffToken), ENV, deps),
    true,
  );
  // JWKS is cached across verifications for the same team domain.
  assert.equal(counter.calls, 1);
});

test("Access header without JWT, or mismatched email, is rejected", async () => {
  clearJwksCache();
  const { pair, jwk } = await makeKeys();
  const deps = { fetch: jwksFetch(jwk) };
  assert.equal(await isStaff(accessRequest("owner@example.com", null), ENV, deps), false);
  const token = await signJwt(pair.privateKey, claims());
  assert.equal(await isStaff(accessRequest("employee@example.com", token), ENV, deps), false);
  assert.equal(await isStaff(accessRequest(null, token), ENV, deps), false);
});

test("wrong aud, wrong iss, expired, and tampered JWTs are rejected", async () => {
  clearJwksCache();
  const { pair, jwk } = await makeKeys();
  const deps = { fetch: jwksFetch(jwk) };
  for (const bad of [
    claims({ aud: "someone-elses-app" }),
    claims({ iss: "https://evil.cloudflareaccess.com" }),
    claims({ exp: now - 60 }),
    claims({ email: "stranger@example.com" }),
  ]) {
    const token = await signJwt(pair.privateKey, bad);
    const email = bad.email;
    assert.equal(await isStaff(accessRequest(email, token), ENV, deps), false,
      JSON.stringify(bad));
  }
  // Tamper with the payload after signing.
  const token = await signJwt(pair.privateKey, claims());
  const [head, , signature] = token.split(".");
  const forged = `${head}.${b64url(JSON.stringify(claims({ email: "employee@example.com" })))}.${signature}`;
  assert.equal(await verifyAccessJwt(forged, ENV, deps), null);
  // Signed by a different key than the JWKS publishes.
  const other = await makeKeys();
  const foreign = await signJwt(other.pair.privateKey, claims());
  assert.equal(await verifyAccessJwt(foreign, ENV, deps), null);
});

test("Access path disabled when ACCESS_* env unset; oai path unchanged", async () => {
  clearJwksCache();
  const { pair, jwk } = await makeKeys();
  const token = await signJwt(pair.privateKey, claims());
  const deps = { fetch: jwksFetch(jwk) };
  for (const env of [
    { OWNER_EMAIL: ENV.OWNER_EMAIL },
    { OWNER_EMAIL: ENV.OWNER_EMAIL, ACCESS_TEAM_DOMAIN: TEAM },
    { OWNER_EMAIL: ENV.OWNER_EMAIL, ACCESS_AUD: AUD },
  ]) {
    assert.equal(await isStaff(accessRequest("owner@example.com", token), env, deps), false);
  }
  const oai = new Request("https://example.com/counter", {
    headers: {
      "oai-authenticated-user-email": "second@example.com",
      "oai-authenticated-user-id": "u2",
    },
  });
  assert.equal(await isStaff(oai, ENV, deps), true);
  const oaiStranger = new Request("https://example.com/counter", {
    headers: {
      "oai-authenticated-user-email": "stranger@example.com",
      "oai-authenticated-user-id": "u3",
    },
  });
  assert.equal(await isStaff(oaiStranger, ENV, deps), false);
});

import { resolveStaffUi } from "../worker/auth/staff-ui.mjs";

test("staff UI: /staff serves counter page for staff, rejects others", async () => {
  const staffReq = new Request("https://example.com/staff", {
    headers: {
      "oai-authenticated-user-email": "employee@example.com",
      "oai-authenticated-user-id": "u1",
    },
  });
  const served = await resolveStaffUi(staffReq, ENV);
  assert.equal(served.action, "serve");
  assert.equal(new URL(served.request.url).pathname, "/");

  const alias = await resolveStaffUi(
    new Request("https://example.com/counter-ui", { headers: staffReq.headers }),
    ENV,
  );
  assert.equal(alias.action, "serve");

  const anon = await resolveStaffUi(new Request("https://example.com/staff"), ENV);
  assert.equal(anon.action, "reject");
});

test("staff UI: root redirects unauthenticated to /staff, serves staff", async () => {
  const anon = await resolveStaffUi(new Request("https://example.com/"), ENV);
  assert.deepEqual(anon, { action: "redirect", location: "/staff" });

  const staffReq = new Request("https://example.com/", {
    headers: {
      "oai-authenticated-user-email": "owner@example.com",
      "oai-authenticated-user-id": "u0",
    },
  });
  const served = await resolveStaffUi(staffReq, ENV);
  assert.equal(served.action, "serve");
  assert.equal(new URL(served.request.url).pathname, "/");

  // Non-UI paths untouched.
  assert.equal(
    await resolveStaffUi(new Request("https://example.com/privacy"), ENV),
    null,
  );
});

test("verified training reviewers have dashboard permissions only", async () => {
  clearJwksCache();
  const { pair, jwk } = await makeKeys();
  const deps = { fetch: jwksFetch(jwk) };
  const email = "reviewer@example.com";
  const env = { ...ENV, TRAINING_EMAILS: email };
  const token = await signJwt(pair.privateKey, claims({ email }));
  const request = accessRequest(email, token);
  assert.equal(await trainingEmail(request, env, deps), email);
  assert.equal(await isStaff(request, env, deps), false);
  assert.equal(await trainingEmail(request, ENV, deps), null);
  assert.equal(await trainingEmail(accessRequest(email, null), env, deps), null);
  assert.equal(await trainingEmail(accessRequest(ENV.OWNER_EMAIL, await signJwt(pair.privateKey, claims())), env, deps), ENV.OWNER_EMAIL);
  clearJwksCache();
});
