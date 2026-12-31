// Staff authorization for the counter page/APIs and training review.
//
// Two identity sources, either may authorize an allowlisted email:
//  1. Legacy OpenAI Sites headers (oai-authenticated-user-*), unchanged
//     for local/demo use.
//  2. Cloudflare Access: the cf-access-authenticated-user-email header
//     is trusted ONLY alongside a Cf-Access-Jwt-Assertion whose RS256
//     signature verifies against the team JWKS and whose iss/aud/exp
//     claims match ACCESS_TEAM_DOMAIN / ACCESS_AUD. The header alone
//     proves nothing (anyone can send it), so it is never sufficient.
// If ACCESS_TEAM_DOMAIN or ACCESS_AUD is unset the Access path is
// disabled and fails closed; the oai path is unaffected.
//
// Allowlist: OWNER_EMAIL plus optional STAFF_EMAILS (comma-separated).

const JWKS_TTL_MS = 60 * 60 * 1000;
const jwksCache = new Map(); // teamDomain -> { expiresAt, keys: Map<kid, CryptoKey> }

export function clearJwksCache() {
  jwksCache.clear();
}

export function allowlistEmails(env) {
  const emails = new Set();
  const add = (value) => {
    const email = value?.trim().toLowerCase();
    if (email) emails.add(email);
  };
  add(env?.OWNER_EMAIL);
  for (const part of String(env?.STAFF_EMAILS ?? "").split(",")) add(part);
  return emails;
}

function isAllowlisted(env, email) {
  return Boolean(email) && allowlistEmails(env).has(email.trim().toLowerCase());
}

// Legacy OpenAI Sites identity. Returns the email or null.
export function oaiStaffEmail(request, env) {
  const email = request.headers.get("oai-authenticated-user-email");
  if (!email || !request.headers.has("oai-authenticated-user-id")) return null;
  return isAllowlisted(env, email) ? email.toLowerCase() : null;
}

function normalizeTeamDomain(value) {
  const domain = String(value ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  // Bare hostname only: no path, port, or credentials smuggled into
  // the JWKS/issuer URL we construct from it.
  return /^[a-z0-9.-]+$/.test(domain) && domain.includes(".") ? domain : null;
}

function base64UrlDecode(segment) {
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function decodeJsonSegment(segment) {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(segment)));
}

async function teamKeys(teamDomain, fetchImpl) {
  const cached = jwksCache.get(teamDomain);
  if (cached && cached.expiresAt > Date.now()) return cached.keys;
  const response = await fetchImpl(
    `https://${teamDomain}/cdn-cgi/access/certs`,
    { headers: { Accept: "application/json" } },
  );
  if (!response.ok) throw new Error(`JWKS fetch failed: ${response.status}`);
  const { keys } = await response.json();
  const imported = new Map();
  for (const jwk of keys ?? []) {
    if (jwk.kty !== "RSA" || !jwk.kid) continue;
    imported.set(
      jwk.kid,
      await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
  }
  if (!imported.size) throw new Error("JWKS contained no RSA keys");
  jwksCache.set(teamDomain, { expiresAt: Date.now() + JWKS_TTL_MS, keys: imported });
  return imported;
}

// Verifies a Cloudflare Access JWT. Returns the claims' email, or null
// for any failure (bad signature, wrong iss/aud, expired, malformed).
export async function verifyAccessJwt(token, env, deps = {}) {
  const teamDomain = normalizeTeamDomain(env?.ACCESS_TEAM_DOMAIN);
  // One AUD tag per Access application; comma-separate if staff paths
  // are split across multiple applications.
  const expectedAuds = String(env?.ACCESS_AUD ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  if (!teamDomain || !expectedAuds.length || !token) return null;
  const fetchImpl = deps.fetch ?? fetch;
  const nowSeconds = Math.floor((deps.now ?? Date.now()) / 1000);
  try {
    const [headerSeg, payloadSeg, signatureSeg, ...rest] = token.split(".");
    if (!headerSeg || !payloadSeg || !signatureSeg || rest.length) return null;
    const header = decodeJsonSegment(headerSeg);
    if (header.alg !== "RS256" || !header.kid) return null;
    const claims = decodeJsonSegment(payloadSeg);
    if (claims.iss !== `https://${teamDomain}`) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.some((aud) => expectedAuds.includes(aud))) return null;
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return null;
    if (typeof claims.nbf === "number" && claims.nbf > nowSeconds) return null;
    if (typeof claims.email !== "string" || !claims.email) return null;
    const keys = await teamKeys(teamDomain, fetchImpl);
    const key = keys.get(header.kid);
    if (!key) return null;
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlDecode(signatureSeg),
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`),
    );
    return valid ? claims.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

// Cloudflare Access identity: header email must match the verified
// JWT email and be allowlisted. Returns the email or null.
export async function accessStaffEmail(request, env, deps = {}) {
  const headerEmail = request.headers
    .get("cf-access-authenticated-user-email")
    ?.trim()
    .toLowerCase();
  if (!headerEmail) return null;
  const jwtEmail = await verifyAccessJwt(
    request.headers.get("cf-access-jwt-assertion"),
    env,
    deps,
  );
  if (!jwtEmail || jwtEmail !== headerEmail) return null;
  return isAllowlisted(env, jwtEmail) ? jwtEmail : null;
}

// Combined guard. Returns the authorized staff email, or null.
export async function staffEmail(request, env, deps = {}) {
  return oaiStaffEmail(request, env) ?? (await accessStaffEmail(request, env, deps));
}

export async function isStaff(request, env, deps = {}) {
  return (await staffEmail(request, env, deps)) !== null;
}

// Additional reviewers must authenticate through Cloudflare Access.
// Keep their permissions separate from counter and practice access.
export function trainingEmail(request, env, deps = {}) {
  return oaiStaffEmail(request, env) ?? accessStaffEmail(request, {
    ...env,
    STAFF_EMAILS: [env.STAFF_EMAILS, env.TRAINING_EMAILS].filter(Boolean).join(","),
  }, deps);
}
