import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/options";
import dbConnect from "@/lib/mongodb";
import User from "@/models/User";
import { PROFILE_SAVE_ERROR, profileJobDetailError, validateProfileInput } from "@/lib/auth/profile-validation";
import type { ProfileSnapshot } from "@/lib/profile-labels";

type ProfileUser = {
  profile?: ProfileSnapshot;
  onboardingCompleted?: boolean;
  requiresTermsAcceptance?: boolean;
};

async function authorizedUserId() {
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id ?? "";
  return /^[a-f\d]{24}$/i.test(id) ? id : "";
}

function profileResponse(user: ProfileUser) {
  const profile = user.profile ?? {};
  return {
    ok: true,
    profile: {
      job: profile.job ?? "",
      level: profile.level ?? "",
      concerns: profile.concerns ?? [],
      jobDetail: profile.jobDetail ?? "",
      targetCompany: profile.targetCompany ?? "",
      educationLevel: profile.educationLevel ?? "",
      graduationStatus: profile.graduationStatus ?? "",
      major: profile.major ?? "",
    },
    onboardingCompleted: user.onboardingCompleted === true,
    requiresTermsAcceptance: user.requiresTermsAcceptance === true,
  };
}

function failure(error: unknown) {
  console.error("[profile] Request failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
  return NextResponse.json({ ok: false, error: PROFILE_SAVE_ERROR }, { status: 500 });
}

export async function GET() {
  try {
    const id = await authorizedUserId();
    if (!id) return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 });
    await dbConnect();
    const user = await User.findById(id).select("profile onboardingCompleted requiresTermsAcceptance").lean();
    if (!user) return NextResponse.json({ ok: false, error: "로그인 정보를 확인할 수 없습니다. 다시 로그인해주세요." }, { status: 401 });
    return NextResponse.json(profileResponse(user), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const id = await authorizedUserId();
    if (!id) return NextResponse.json({ ok: false, error: "로그인이 필요합니다." }, { status: 401 });
    const body: unknown = await req.json().catch(() => null);
    await dbConnect();
    const user = await User.findById(id).select("profile.job profile.jobDetail onboardingCompleted requiresTermsAcceptance").lean();
    if (!user) return NextResponse.json({ ok: false, error: "로그인 정보를 확인할 수 없습니다. 다시 로그인해주세요." }, { status: 401 });
    if (user.requiresTermsAcceptance === true) {
      return NextResponse.json({ ok: false, error: "먼저 서비스 약관에 동의해주세요." }, { status: 409 });
    }
    const onboarding = user.onboardingCompleted !== true;
    const profile = validateProfileInput(body, onboarding, user.profile);
    if (!profile) {
      return NextResponse.json({ ok: false, error: profileJobDetailError(body, onboarding, user.profile) ?? "필수 항목을 선택하고 입력 내용을 확인해주세요." }, { status: 400 });
    }
    // Dotted updates preserve optional education and existing concerns in edit mode.
    const fields: Record<string, unknown> = Object.fromEntries(
      Object.entries(profile).map(([key, value]) => ["profile." + key, value]),
    );
    if (onboarding) fields.onboardingCompleted = true;
    const updated = await User.findOneAndUpdate(
      { _id: id, requiresTermsAcceptance: { $ne: true } },
      { $set: fields },
      { new: true, runValidators: true },
    ).select("profile onboardingCompleted requiresTermsAcceptance").lean();
    if (!updated) return NextResponse.json({ ok: false, error: PROFILE_SAVE_ERROR }, { status: 409 });
    return NextResponse.json(profileResponse(updated), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
