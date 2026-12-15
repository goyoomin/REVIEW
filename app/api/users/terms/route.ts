import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/options";

import dbConnect from "@/lib/mongodb";
import User from "@/models/User";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const voice = !!body.voice;
  const privacy = !!body.privacy;
  const event = !!body.event;

  // 필수 동의 체크(원하시면 여기서 서버에서도 강제)
  if (!voice || !privacy) {
    return NextResponse.json(
      { ok: false, error: "voice/privacy agreement required" },
      { status: 400 }
    );
  }

  await dbConnect();

  const updated = await User.findOneAndUpdate(
    { email: session.user.email },
    {
      $set: {
        termsAgreedAt: new Date(),
        requiresTermsAcceptance: false,
        "agreements.voice": voice,
        "agreements.privacy": privacy,
        "agreements.event": event,
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
