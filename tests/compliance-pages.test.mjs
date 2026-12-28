import test from "node:test";
import assert from "node:assert/strict";
import { handleCompliancePage } from "../worker/compliance-pages.mjs";

const env = { PUBLIC_BASE_URL: "https://cookie-ai.example.com" };

function get(path, environment = env) {
  return handleCompliancePage(
    new Request("https://cookie-ai.example.com" + path),
    environment
  );
}

test("/texting shows the exact sign-up flow with disclosures", async () => {
  const response = get("/texting");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.equal(
    response.headers.get("cache-control"),
    "public, max-age=3600"
  );

  const html = await response.text();
  assert.match(html, /Iverson Cookies Text Messaging/);
  // Both consent paths.
  assert.match(html, /texts us first/i);
  assert.match(html, /only after the customer says yes/i);
  assert.match(html, /one requested text only/i);
  assert.match(html, /do not send\s+marketing/i);
  // Verbatim verbal consent script.
  assert.match(
    html,
    /I can text you the pickup ordering link\. Is it okay to send one\s+text to this number\? Message and data rates may apply, and you\s+can reply STOP to opt out\./
  );
  // Required disclosures.
  assert.match(html, /Message frequency varies by\s+conversation/);
  assert.match(html, /Message and data rates may apply/);
  assert.match(html, /STOP/);
  assert.match(html, /HELP/);
  // Sample messages identify the sender.
  assert.match(html, /Iverson Cookies: Here's your pickup ordering link/);
  assert.match(html, /Iverson Cookies: We're open today until 7 PM/);
  // Business facts and links.
  assert.match(html, /3813 Branch Ave, Temple Hills, MD 20748/);
  assert.match(html, /Monday-Saturday 10 AM-7 PM, Sunday noon-5 PM/);
  assert.match(html, /iversoncookies\.com/);
  assert.match(html, /href="https:\/\/cookie-ai\.example\.com\/privacy"/);
  assert.match(html, /href="https:\/\/cookie-ai\.example\.com\/terms"/);
});

test("/privacy states mobile consent is never shared for marketing", async () => {
  const response = get("/privacy");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);

  const html = await response.text();
  assert.match(html, /Privacy Policy/);
  assert.match(
    html,
    /We do not sell or share your SMS opt-in data or personal\s+information with third parties for marketing purposes/
  );
  assert.match(html, /phone number/);
  assert.match(html, /transcripts/);
  assert.match(html, /Twilio/);
  assert.match(html, /Cloudflare/);
  assert.match(html, /Square/);
  assert.match(html, /STOP/);
});

test("/terms covers frequency, rates, STOP/HELP, carrier liability", async () => {
  const response = get("/terms");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);

  const html = await response.text();
  assert.match(html, /Terms &amp; Conditions/);
  assert.match(html, /Message frequency varies by conversation/);
  assert.match(html, /Message and data rates may apply/);
  assert.match(html, /STOP/);
  assert.match(html, /HELP/);
  assert.match(html, /carriers are not liable for delayed or undelivered/i);
});

test("links are relative when PUBLIC_BASE_URL is unset", async () => {
  const html = await get("/texting", {}).text();
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
});

test("non-GET on a compliance path is 405", () => {
  const response = handleCompliancePage(
    new Request("https://cookie-ai.example.com/texting", {
      method: "POST"
    }),
    env
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});

test("unknown paths fall through to normal routing", () => {
  assert.equal(get("/counter"), null);
  assert.equal(get("/"), null);
  assert.equal(get("/texting/extra"), null);
});
