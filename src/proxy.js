import { NextResponse } from "next/server";
import { SESSION_COOKIE, authConfigured, verifySession } from "@/lib/auth/token";

/**
 * Login gate (Next 16 "proxy", formerly middleware). When the database and
 * Google sign-in are configured, every page and API needs a valid login
 * cookie; otherwise the app runs open as a local prototype (as before).
 * The role is NOT decided here — routes re-check the user in the database.
 */

// /api/scheduler/tick has its own secret (CRON_SECRET). A project's event
// callback is signed with the secret given to that project (projectEvents.js).
const PUBLIC = [/^\/login(\/|$)/, /^\/api\/auth\//, /^\/api\/scheduler\/tick$/, /^\/api\/connectors\/projects\/[a-z0-9_]+\/events$/];

export function proxy(request) {
  if (!authConfigured()) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  if (verifySession(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return Response.json({ error: { type: "unauthenticated", message: "Please sign in." } }, { status: 401 });
  }
  const url = new URL("/login", request.url);
  if (pathname !== "/") url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except Next's own files and static assets.
  matcher: ["/((?!_next/static|_next/image|brand/|icon.png|apple-icon.png|favicon.ico).*)"],
};
