import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";

import dbConnect from "@/lib/mongodb";
import User from "@/models/User";
import {
  checkApiRateLimit,
  createRateLimitIdentifier,
} from "@/lib/api/rate-limit";
import { rateLimitedResponse } from "@/lib/api/record-access";
import { API_RATE_LIMITS } from "@/lib/config/security";
import { isInternalAccountEmail } from "@/lib/auth/internal-account-email";
import { validateSignupInput } from "@/lib/auth/signup-validation";
import { signupRequestIdentifier } from "@/lib/auth/signup-request";

export async function POST(req: Request) {
  try {
    const input = validateSignupInput(await req.json().catch(() => null));
    if (!input) {
      return NextResponse.json(
        { ok: false, error: "이름(100자 이하), 올바른 이메일, 비밀번호(6자 이상·UTF-8 72바이트 이하)를 입력해 주세요." },
        { status: 400 }
      );
    }
    const { name, email, password } = input;

    if (isInternalAccountEmail(email)) {
      return NextResponse.json(
        { ok: false, error: "사용할 수 없는 이메일 주소입니다." },
        { status: 400 }
      );
    }

    // Independent buckets: rotating addresses must not reset the network limit.
    for (const identifier of [signupRequestIdentifier(req.headers), createRateLimitIdentifier("email", email)]) {
      const rateLimit = await checkApiRateLimit({ scope: "auth_signup", identifier, ...API_RATE_LIMITS.authSignup });
      if (!rateLimit.ok) return rateLimitedResponse(rateLimit.retryAfterSeconds);
    }

    await dbConnect();

    // 이메일 중복 체크
    const emailExists = await User.findOne({ email }).select("_id").lean();
    if (emailExists) {
      return NextResponse.json(
        { ok: false, error: "이미 가입된 이메일입니다." },
        { status: 409 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await User.create({
      name,
      email,
      passwordHash,
      provider: "credentials",
      providerAccountId: null,

      image: "",
      termsAgreedAt: null,
      requiresTermsAcceptance: true,
      onboardingCompleted: false,

      agreements: {
        voice: false,
        privacy: false,
        event: false,
      },

      profile: {
        job: "",
        level: "",
        concerns: [],
        jobDetail: "",
        targetCompany: "",
      },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === 11000) {
      return NextResponse.json({ ok: false, error: "이미 가입된 이메일입니다." }, { status: 409 });
    }
    console.error(err);
    return NextResponse.json(
      { ok: false, error: "회원가입에 실패했습니다." },
      { status: 500 }
    );
  }
}
