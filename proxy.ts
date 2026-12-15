import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
import { withPostLoginTarget } from "@/lib/auth/onboarding-policy";

const PROTECTED_PREFIXES = [
  "/main",
  "/record",
  "/interview-results",
  "/resume",
  "/profile-setup",
  "/interview-prep",
] as const;

function isProtectedPath(pathname: string) {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // OAuth state cookies belong to the host where signIn starts. NextAuth sends
  // callbacks to NEXTAUTH_URL, so start login there even when a Vercel alias is used.
  if (pathname === "/login" && process.env.NODE_ENV === "production" && process.env.NEXTAUTH_URL) {
    const authUrl = new URL(process.env.NEXTAUTH_URL);
    if (authUrl.protocol === "https:" && req.nextUrl.origin !== authUrl.origin) {
      const loginUrl = new URL("/login", authUrl.origin);
      loginUrl.search = req.nextUrl.search;
      return NextResponse.redirect(loginUrl);
    }
  }

  if (!isProtectedPath(pathname)) {
    return NextResponse.next();
  }

  const token = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  });

  if (token && typeof token.userId === "string" && /^[a-f\d]{24}$/i.test(token.userId)) {
    if (token.requiresTermsAcceptance === true) {
      return NextResponse.redirect(new URL(withPostLoginTarget("/terms", req.nextUrl.pathname + req.nextUrl.search), req.url));
    }

    return NextResponse.next();
  }

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("callbackUrl", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/login",
    "/main/:path*",
    "/record/:path*",
    "/interview-results/:path*",
    "/resume/:path*",
    "/profile-setup/:path*",
    "/interview-prep/:path*",
  ],
};
