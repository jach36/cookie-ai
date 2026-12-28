import { staffEmail } from "./staff.mjs";

// Counter UI lives at Next root "/", but Cloudflare Access cannot
// protect "/" without a blank path, which would cover the whole
// hostname (voice/SMS/webhooks included). So staff enter via
// /staff (alias /counter-ui), an Access-protectable path that
// internally rewrites to "/" with oai identity headers injected.
// The page's API calls go to /counter, already an Access
// destination and staff-guarded in worker/phone.mjs.
export const STAFF_UI_PATHS = ["/staff", "/counter-ui"];

export async function resolveStaffUi(request, env, deps = {}) {
  const url = new URL(request.url);
  const isStaffPath = STAFF_UI_PATHS.includes(url.pathname);
  if (!isStaffPath && url.pathname !== "/") return null;

  const email = await staffEmail(request, env, deps);
  if (!email) {
    // Root: send browsers to the Access door at /staff.
    // Staff paths unauthenticated: fail closed (Access normally
    // intercepts before the Worker ever sees these).
    if (url.pathname === "/") {
      return { action: "redirect", location: "/staff" };
    }
    return { action: "reject" };
  }

  const headers = new Headers(request.headers);
  if (!headers.has("oai-authenticated-user-id")) {
    headers.set("oai-authenticated-user-id", `access:${email}`);
    headers.set("oai-authenticated-user-email", email);
  }
  url.pathname = "/";
  return {
    action: "serve",
    request: new Request(url, { method: request.method, headers }),
  };
}
