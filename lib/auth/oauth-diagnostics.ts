import type { NextRequest } from "next/server";

type AuthRouteContext = { params: Promise<{ nextauth: string[] }> };
type AuthRouteHandler = (request: NextRequest, context: AuthRouteContext) => Promise<Response>;

function configuredOrigin() {
  try {
    return process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : null;
  } catch {
    return "invalid";
  }
}

// Log only cookie presence and hosts. OAuth codes, state values, cookies and
// authorization URLs must never be included in these diagnostics.
export function withOAuthDiagnostics(handler: AuthRouteHandler): AuthRouteHandler {
  return async (request, context) => {
    const { nextauth } = await context.params;
    const [action, provider] = nextauth;
    const diagnose = provider === "kakao" && (action === "signin" || action === "callback");
    const details = diagnose ? {
      action,
      provider,
      method: request.method,
      requestHost: request.headers.get("host") ?? request.nextUrl.host,
      configuredOrigin: configuredOrigin(),
      secureStateCookiePresent: request.cookies.has("__Secure-next-auth.state"),
      stateCookiePresent: request.cookies.has("next-auth.state"),
      nonceCookiePresent: request.cookies.has("__Secure-next-auth.nonce") || request.cookies.has("next-auth.nonce"),
      stateParameterPresent: request.nextUrl.searchParams.has("state"),
    } : null;

    if (details && action === "callback") {
      console.info("[auth] OAuth cookie diagnostics", { ...details, phase: "callback-request" });
    }

    const response = await handler(request, context);
    if (details && action === "signin") {
      const setCookie = response.headers.get("set-cookie") ?? "";
      console.info("[auth] OAuth cookie diagnostics", {
        ...details,
        phase: "signin-response",
        status: response.status,
        stateCookieIssued: /(?:^|,\s*)(?:__Secure-)?next-auth\.state=/.test(setCookie),
        nonceCookieIssued: /(?:^|,\s*)(?:__Secure-)?next-auth\.nonce=/.test(setCookie),
      });
    }
    return response;
  };
}
