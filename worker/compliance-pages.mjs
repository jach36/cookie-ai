// Public compliance pages for Twilio A2P 10DLC registration.
//
// These pages show the exact text-messaging sign-up (consent) flow,
// the privacy policy, and the messaging terms. They are public on
// purpose: carriers and reviewers must be able to open them without
// a login. They contain no secrets and no phone numbers.

const BUSINESS = {
  name: "Iverson Cookies",
  address: "3813 Branch Ave, Temple Hills, MD 20748",
  hours: "Monday-Saturday 10 AM-7 PM, Sunday noon-5 PM Eastern",
  website: "iversoncookies.com",
  websiteUrl: "https://iversoncookies.com"
};

const CONSENT_SCRIPT =
  "I can text you the pickup ordering link. Is it okay to send one " +
  "text to this number? Message and data rates may apply, and you " +
  "can reply STOP to opt out.";

function baseUrl(env) {
  const raw = env?.PUBLIC_BASE_URL?.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function page(env, title, bodyHtml) {
  const base = baseUrl(env);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | ${BUSINESS.name}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
         margin: 0; padding: 24px 16px 48px; color: #2b2118; background: #fffaf3;
         line-height: 1.55; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 1.6rem; margin: 0 0 4px; }
  h2 { font-size: 1.15rem; margin: 28px 0 8px; }
  p, li { font-size: 1rem; }
  .sub { color: #6b5a4a; margin-top: 0; }
  .card { background: #ffffff; border: 1px solid #ead9c2; border-radius: 12px;
          padding: 16px 20px; margin: 16px 0; }
  blockquote { margin: 12px 0; padding: 12px 16px; background: #fdf3e3;
               border-left: 4px solid #c98a3d; border-radius: 0 8px 8px 0;
               font-style: italic; }
  .sample { background: #f3f6f3; border: 1px solid #d8e2d8; border-radius: 12px;
            padding: 12px 16px; margin: 10px 0; }
  footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #ead9c2;
           color: #6b5a4a; font-size: 0.92rem; }
  a { color: #9a5b14; }
</style>
</head>
<body>
<main>
${bodyHtml}
<footer>
  <p>${BUSINESS.name} &middot; ${BUSINESS.address}<br>
  Hours: ${BUSINESS.hours}<br>
  Website: <a href="${BUSINESS.websiteUrl}">${BUSINESS.website}</a></p>
  <p><a href="${base}/texting">Text Messaging</a> &middot;
     <a href="${base}/privacy">Privacy Policy</a> &middot;
     <a href="${base}/terms">Terms &amp; Conditions</a></p>
</footer>
</main>
</body>
</html>`;
}

export function buildTextingPage(env) {
  const base = baseUrl(env);
  return page(env, "Text Messaging", `
<h1>${BUSINESS.name} Text Messaging</h1>
<p class="sub">How customers sign up for text messages from ${BUSINESS.name},
and exactly what they receive.</p>

<div class="card">
  <p><strong>Program name:</strong> ${BUSINESS.name} Text Messaging</p>
  <p><strong>Message frequency:</strong> Message frequency varies by
  conversation. We only reply to messages you send us, or send a single
  text you specifically requested during a phone call. We do not send
  marketing or promotional texts.</p>
  <p><strong>Cost:</strong> Message and data rates may apply.</p>
  <p><strong>Opt out:</strong> Reply <strong>STOP</strong> to opt out at
  any time. Reply <strong>HELP</strong> for help.</p>
</div>

<h2>How sign-up works (the exact flow)</h2>
<p>There is no sign-up form and no mailing list. A customer receives a
text from ${BUSINESS.name} in exactly two situations:</p>

<h2>1. The customer texts us first</h2>
<ol>
  <li>The customer sends a text message to the bakery's texting number,
  for example asking about flavors, prices, or hours.</li>
  <li>Our automated assistant replies by text, answering the question.</li>
  <li>The conversation continues only as long as the customer keeps
  texting. Replying <strong>STOP</strong> ends it immediately.</li>
</ol>
<p>By texting us first, the customer consents to receive replies in
that conversation.</p>

<h2>2. The customer asks for a link during a phone call</h2>
<ol>
  <li>The customer calls the bakery and asks about pickup ordering.</li>
  <li>Our automated assistant asks for verbal permission, word for word:</li>
</ol>
<blockquote>&ldquo;${CONSENT_SCRIPT}&rdquo;</blockquote>
<ol start="3">
  <li>The link is sent <strong>only after the customer says yes</strong>.
  If the customer says no, no text is sent.</li>
  <li>That permission covers <strong>one requested text only</strong>.
  It is not a subscription and no marketing messages follow.</li>
</ol>

<h2>Sample messages</h2>
<div class="sample">${BUSINESS.name}: Here's your pickup ordering link:
${BUSINESS.website}/?mode=pickup &mdash; reply STOP to opt out.</div>
<div class="sample">${BUSINESS.name}: We're open today until 7 PM at
${BUSINESS.address}. Reply STOP to opt out.</div>

<h2>Your choices</h2>
<ul>
  <li>Reply <strong>STOP</strong> to opt out of all text messages.</li>
  <li>Reply <strong>HELP</strong> for help.</li>
  <li>Message frequency varies by conversation; message and data rates
  may apply.</li>
</ul>

<p>See our <a href="${base}/privacy">Privacy Policy</a> and
<a href="${base}/terms">Terms &amp; Conditions</a>.</p>`);
}

export function buildPrivacyPage(env) {
  const base = baseUrl(env);
  return page(env, "Privacy Policy", `
<h1>Privacy Policy</h1>
<p class="sub">${BUSINESS.name} &middot; ${BUSINESS.address}</p>

<h2>What we collect</h2>
<p>When you call or text ${BUSINESS.name}, we collect your phone number,
the content of your text messages, and transcripts of calls with our
automated assistant. We collect this only when you contact us.</p>

<h2>How we use it</h2>
<p>We use this information only to answer your questions, reply to your
text messages, send a link you specifically requested during a call,
and review transcripts to improve our automated assistant. We do not
use it for marketing.</p>

<h2>What we never do</h2>
<p><strong>We do not sell or share your SMS opt-in data or personal
information with third parties for marketing purposes.</strong></p>
<p>Mobile numbers and text-messaging consent are not shared with
third parties or affiliates for marketing or promotional purposes at
any time.</p>

<h2>Service providers</h2>
<p>We use service providers to operate our phone and texting service,
including Twilio (calls and text delivery), Cloudflare (hosting), and
Square (online ordering and payments). These providers process your
information only to provide their service to us, not for their own
marketing.</p>

<h2>Retention</h2>
<p>Call and message transcripts are kept for up to 90 days so we can
review quality and train our automated assistant to answer better,
then they are deleted. We do not record call audio.</p>

<h2>Opting out</h2>
<p>Reply <strong>STOP</strong> to any text message to opt out of all
text messages from ${BUSINESS.name}. Reply <strong>HELP</strong> for
help. Message and data rates may apply.</p>

<h2>Contact</h2>
<p>Questions about this policy: visit
<a href="${BUSINESS.websiteUrl}">${BUSINESS.website}</a> or contact us
at ${BUSINESS.name}, ${BUSINESS.address}. Hours: ${BUSINESS.hours}.</p>

<p>See also our <a href="${base}/texting">Text Messaging</a> page and
<a href="${base}/terms">Terms &amp; Conditions</a>.</p>`);
}

export function buildTermsPage(env) {
  const base = baseUrl(env);
  return page(env, "Terms & Conditions", `
<h1>Terms &amp; Conditions</h1>
<p class="sub">${BUSINESS.name} Text Messaging</p>

<h2>SMS Terms</h2>
<h3>Program description</h3>
<p>The ${BUSINESS.name} Text Messaging program lets customers text the
bakery with questions and receive replies, and lets customers who ask
during a phone call receive one text containing a requested pickup
ordering link. Sign-up works exactly as described on our
<a href="${base}/texting">Text Messaging</a> page. We do not send
marketing or promotional text messages.</p>

<h2>Message frequency</h2>
<p>Message frequency varies by conversation. You will only receive
replies to messages you send, or a single text you requested.</p>

<h2>Cost</h2>
<p>Message and data rates may apply, depending on your mobile plan.</p>

<h2>Opt out and help</h2>
<p>Reply <strong>STOP</strong> to opt out at any time; you will receive
one confirmation message and no further texts. Reply
<strong>HELP</strong> for help.</p>

<h2>Carrier liability</h2>
<p>Mobile carriers are not liable for delayed or undelivered messages.</p>

<h2>Eligibility</h2>
<p>You must be the account holder, or have the account holder's
permission, for the phone number you use to text us.</p>

<h2>Changes</h2>
<p>We may update these terms from time to time. The current version
will always be posted on this page; continued use of the texting
service after a change means you accept the updated terms.</p>

<p>See our <a href="${base}/privacy">Privacy Policy</a> and
<a href="${base}/texting">Text Messaging</a> page. ${BUSINESS.name},
${BUSINESS.address}. Hours: ${BUSINESS.hours}. Website:
<a href="${BUSINESS.websiteUrl}">${BUSINESS.website}</a>.</p>`);
}

const PAGES = new Map([
  ["/texting", buildTextingPage],
  ["/privacy", buildPrivacyPage],
  ["/terms", buildTermsPage]
]);

// Returns a Response for the public compliance pages, or null when the
// path is not one of them (so normal routing continues).
export function handleCompliancePage(request, env) {
  const url = new URL(request.url);
  const build = PAGES.get(url.pathname);
  if (!build) return null;

  if (request.method !== "GET") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET" }
    });
  }

  return new Response(build(env), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    }
  });
}
