// Single-user login: browser basic auth against CRM_PASSWORD. Any user name works.
// The JSON API (/api/v1) also accepts an x-api-key header equal to CRM_API_KEY, for scripts and other apps.
import { NextResponse, type NextRequest } from "next/server";

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export function middleware(req: NextRequest) {
  const key = process.env.CRM_API_KEY;
  if (key && req.nextUrl.pathname.startsWith("/api/v1/") && same(req.headers.get("x-api-key") ?? "", key)) return NextResponse.next();

  const pw = process.env.CRM_PASSWORD;
  if (!pw) {
    if (process.env.NODE_ENV === "production") return new NextResponse("Set CRM_PASSWORD", { status: 500 });
    return NextResponse.next();
  }
  const h = req.headers.get("authorization") ?? "";
  const [, b64] = h.split(" ");
  let given = "";
  try { given = b64 ? atob(b64).split(":").slice(1).join(":") : ""; } catch { /* bad header */ }
  if (same(given, pw)) return NextResponse.next();
  return new NextResponse("Login required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="crm"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|healthz).*)"] };
