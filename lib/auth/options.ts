import type { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import GoogleProvider from "next-auth/providers/google";
import KakaoProvider from "next-auth/providers/kakao";
import NaverProvider from "next-auth/providers/naver";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";

import dbConnect from "@/lib/mongodb";
import User from "@/models/User";
import { decideSocialLogin, isOAuthProviderConfigured, normalizeSocialEmail, resolveSocialAccountEmail } from "@/lib/auth/social-login-policy";
import { kakaoSocialProfile, naverSocialProfile, socialProfileUpdate } from "@/lib/auth/social-profile";
import {
  checkApiRateLimit,
  createRateLimitIdentifier,
} from "@/lib/api/rate-limit";
import { API_RATE_LIMITS } from "@/lib/config/security";

const ONE_DAY = 60 * 60 * 24; // seconds
const THIRTY_DAYS = 60 * 60 * 24 * 30; // seconds
const kakaoClientId = process.env.KAKAO_CLIENT_ID ?? process.env.AUTH_KAKAO_ID;
const kakaoClientSecret =
  process.env.KAKAO_CLIENT_SECRET ?? process.env.AUTH_KAKAO_SECRET;

type ReviewAuthUser = {
  id: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  remember?: boolean;
};

type ReviewToken = JWT & {
  remember?: boolean;
  userId?: string;
  termsAgreed?: boolean;
  requiresTermsAcceptance?: boolean;
  onboardingCompleted?: boolean;
  exp?: number;
};

type ReviewSession = {
  user?: {
    id?: string;
    email?: string | null;
    name?: string | null;
    image?: string | null;
  };
  termsAgreed?: boolean;
  requiresTermsAcceptance?: boolean;
  onboardingCompleted?: boolean;
  remember?: boolean;
};

export const authOptions: NextAuthOptions = {
  providers: [
    // 이메일/비밀번호 로그인
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "이메일", type: "text" },
        password: { label: "비밀번호", type: "password" },
        remember: { label: "remember", type: "text" }, // "1" | "0"
      },
      async authorize(credentials) {
        const email = credentials?.email?.trim().toLowerCase();
        const password = credentials?.password ?? "";
        const remember = credentials?.remember === "1";

        if (!email || !password) return null;

        try {
          await dbConnect();
          const rateLimit = await checkApiRateLimit({
            scope: "auth_login",
            identifier: createRateLimitIdentifier(email),
            ...API_RATE_LIMITS.authLogin,
          });
          if (!rateLimit.ok) throw new Error("LoginRateLimited");

          const user = await User.findOne({ email }).select("+passwordHash");
          if (!user || !user.passwordHash) return null;

          const ok = await bcrypt.compare(password, user.passwordHash);
          if (!ok) return null;

          // remember 값을 user 객체에 실어서 jwt 콜백으로 전달
          return {
            id: String(user._id),
            email: user.email,
            name: user.name ?? "",
            image: user.image ?? "",
            remember,
          } as ReviewAuthUser;
        } catch (error) {
          if (error instanceof Error && error.message === "LoginRateLimited") {
            throw error;
          }
          // NextAuth exposes authorize error messages in the callback URL.
          // Return a safe code instead of database connection details.
          console.error("[auth] Credentials login failed", {
            errorType: error instanceof Error ? error.name : "UnknownError",
          });
          throw new Error("LoginServiceUnavailable");
        }
      },
    }),

    // 기존 소셜 로그인
    ...(isOAuthProviderConfigured(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET) ? [GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    })] : []),
    ...(isOAuthProviderConfigured(kakaoClientId, kakaoClientSecret) ? [KakaoProvider({
      clientId: kakaoClientId!,
      clientSecret: kakaoClientSecret!,
      authorization: {
        params: {
          scope: "openid profile_nickname",
        },
      },
      wellKnown: "https://kauth.kakao.com/.well-known/openid-configuration",
      // Allow discovery, token exchange and signing-key requests to finish on cold deployments.
      httpOptions: { timeout: 10000 },
      idToken: true,
      checks: ["state", "nonce"],
      profile: kakaoSocialProfile,
    })] : []),
    ...(isOAuthProviderConfigured(process.env.NAVER_CLIENT_ID, process.env.NAVER_CLIENT_SECRET) ? [NaverProvider({
      clientId: process.env.NAVER_CLIENT_ID!,
      clientSecret: process.env.NAVER_CLIENT_SECRET!,
      profile: naverSocialProfile,
    })] : []),
  ],

  session: {
    strategy: "jwt",
    maxAge: THIRTY_DAYS, // 쿠키/세션 최대치는 길게
  },

  // JWT 최대치도 길게, 실제 만료는 token.exp로 제어
  jwt: {
    maxAge: THIRTY_DAYS,
  },

  secret: process.env.NEXTAUTH_SECRET,
  pages: { signIn: "/login", error: "/login" },

  callbacks: {
    // 소셜 로그인 시 유저 upsert (credentials는 제외)
    async signIn({ user, account }) {
      const provider = account?.provider ?? "credentials";
      if (provider === "credentials") return true;

      try {
        await dbConnect();

        const providerAccountId =
          typeof account?.providerAccountId === "string" ? account.providerAccountId : "";
        if (!providerAccountId) return "/login?error=OAuthCallback";

        const providerUser = await User.findOne({ provider, providerAccountId });
        const email = resolveSocialAccountEmail({
          provider,
          providerAccountId,
          existingEmail: providerUser?.email,
          reportedEmail: user?.email,
        });
        const emailUser = email ? await User.findOne({ email }) : null;
        const decision = decideSocialLogin({
          email,
          providerMatch: Boolean(providerUser),
          emailMatch: Boolean(emailUser),
        });

        if (decision === "reject_email") {
          return "/login?error=OAuthEmailRequired";
        }
        if (decision === "reject_conflict") {
          return "/login?error=OAuthAccountConflict";
        }

        const profileUpdate = socialProfileUpdate(user);
        if (decision === "create") {
          await User.create({
            email,
            passwordHash: null,
            name: profileUpdate.name ?? "",
            image: profileUpdate.image ?? "",
            provider,
            providerAccountId,
            termsAgreedAt: null,
            requiresTermsAcceptance: true,
            onboardingCompleted: false,
            profile: { job: "", level: "", concerns: [] },
            agreements: { voice: false, privacy: false, event: false },
          });
        } else if (providerUser && providerUser.email !== email) {
          return "/login?error=OAuthAccountConflict";
        } else if (providerUser && Object.keys(profileUpdate).length) {
          await User.updateOne(
            { _id: providerUser._id, provider, providerAccountId },
            { $set: profileUpdate },
          );
        }

        // The stored address is the account key; OAuth contact emails are not identity keys.
        user.email = email;

        return true;
      } catch (error) {
        // NextAuth places thrown signIn messages directly in the redirect URL.
        // Fail closed and expose only a stable code, as credentials login does.
        console.error("[auth] Social login failed", {
          provider,
          errorType: error instanceof Error ? error.name : "UnknownError",
        });
        return "/login?error=LoginServiceUnavailable";
      }
    },

    // JWT에 상태 + remember에 따른 exp 설정
    async jwt({ token, user, account }) {
      await dbConnect();

      // 로그인 직후(처음) user 값이 들어옴
      if (user) {
        // credentials에서 넘긴 remember(1/0)
        const rememberFromCreds = (user as ReviewAuthUser).remember;
        // 소셜 로그인은 기본 30일 유지(원하시면 여기서 false로 바꿔도 됩니다)
        const remember =
          typeof rememberFromCreds === "boolean"
            ? rememberFromCreds
            : account?.provider
            ? true
            : true;

        (token as ReviewToken).remember = remember;

        // exp(초 단위) 직접 설정
        const now = Math.floor(Date.now() / 1000);
        (token as ReviewToken).exp = now + (remember ? THIRTY_DAYS : ONE_DAY);

        // userId는 DB에서 끌어오는 로직이 있으니 굳이 여기서 세팅 안 해도 됨
      }

      // Bind the session to the immutable database user ID. Looking up by email on
      // every request could make an old cookie access a newly created account that
      // happens to reuse the same email address.
      const initialUserId = user
        ? account?.provider === "credentials"
          ? String(user.id ?? "")
          : String(
              (
                await User.findOne({
                  provider: account?.provider,
                  providerAccountId: account?.providerAccountId,
                }).select("_id")
              )?._id ?? ""
            )
        : "";
      const boundUserId = initialUserId || (token as ReviewToken).userId || "";
      const dbUser = /^[a-f\d]{24}$/i.test(boundUserId)
        ? await User.findById(boundUserId)
            .select("_id email name image termsAgreedAt requiresTermsAcceptance onboardingCompleted")
            .lean()
        : null;

      if (user && account?.provider !== "credentials" && dbUser) {
        token.email = dbUser.email;
      }

      if (!dbUser || normalizeSocialEmail(dbUser.email) !== normalizeSocialEmail(token.email)) {
        (token as ReviewToken).userId = undefined;
        token.email = null;
        token.name = null;
        token.picture = null;
        (token as ReviewToken).termsAgreed = false;
        (token as ReviewToken).requiresTermsAcceptance = false;
        (token as ReviewToken).onboardingCompleted = false;
        return token;
      }

      (token as ReviewToken).userId = String(dbUser._id);
      token.name = dbUser.name ?? null;
      token.picture = dbUser.image ?? null;
      (token as ReviewToken).termsAgreed = !!dbUser.termsAgreedAt;
      (token as ReviewToken).requiresTermsAcceptance =
        dbUser.requiresTermsAcceptance === true;
      (token as ReviewToken).onboardingCompleted = !!dbUser.onboardingCompleted;

      return token;
    },

    // 세션으로 내려주기
    async session({ session, token }) {
      const reviewSession = session as ReviewSession;
      const reviewToken = token as ReviewToken;

      if (reviewSession.user) {
        reviewSession.user.id = reviewToken.userId;
        reviewSession.user.email = reviewToken.email;
        reviewSession.user.name = reviewToken.name;
        reviewSession.user.image = reviewToken.picture;
      }

      reviewSession.termsAgreed = reviewToken.termsAgreed ?? false;
      reviewSession.requiresTermsAcceptance =
        reviewToken.requiresTermsAcceptance === true;
      reviewSession.onboardingCompleted =
        reviewToken.onboardingCompleted ?? false;

      // (선택) 프론트에서 확인 가능하게 내려줌
      reviewSession.remember = reviewToken.remember ?? true;

      return session;
    },
  },

  // pages: { signIn: "/login" },
};
