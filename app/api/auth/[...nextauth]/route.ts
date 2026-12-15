import NextAuth from "next-auth";
import { withOAuthDiagnostics } from "@/lib/auth/oauth-diagnostics";
import { authOptions } from "@/lib/auth/options";

const handler = withOAuthDiagnostics(NextAuth(authOptions));
export { handler as GET, handler as POST };
