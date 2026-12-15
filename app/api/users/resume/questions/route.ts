export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { ObjectId } from "mongodb";
import OpenAI from "openai";
import { toFile } from "openai/uploads";

import { authOptions } from "@/lib/auth/options";
import {
  checkApiRateLimit,
  createRateLimitIdentifier,
} from "@/lib/api/rate-limit";
import { rateLimitedResponse } from "@/lib/api/record-access";
import { getSafeS3Error } from "@/lib/aws/s3";
import {
  getOpenAIApiKey,
  hasOpenAIApiKey,
  OPENAI_MODELS,
} from "@/lib/config/openai";
import dbConnect from "@/lib/mongodb";
import {
  getResumeFilePayload,
  getResumeItemsFromRawUser,
  getResumeStorage,
} from "@/lib/resume-storage";
import User from "@/models/User";
import { API_RATE_LIMITS } from "@/lib/config/security";

const client = new OpenAI({
  apiKey: getOpenAIApiKey(),
});

type QuestionRequestBody = {
  resumeId?: string;
};

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toRecord(value: unknown): RawRecord {
  return isRecord(value) ? value : {};
}

function toQuestionDocument(data: unknown) {
  const root = toRecord(data);
  const summary = toRecord(root.summary);
  const parsed = toRecord(root.parsed);
  const selfIntro = toRecord(parsed.selfIntro);
  const questions = toRecord(root.questions);
  const validation = toRecord(root.validation);

  return {
    summary: {
      candidateProfile:
        typeof summary.candidateProfile === "string"
          ? summary.candidateProfile
          : "",
      coreSkills: ensureStringArray(summary.coreSkills),
      questionDesignNotes: ensureStringArray(summary.questionDesignNotes),
    },
    parsed: {
      projects: Array.isArray(parsed.projects)
        ? parsed.projects.map((item) => {
            const project = toRecord(item);
            return {
              name: typeof project.name === "string" ? project.name : "",
              role: typeof project.role === "string" ? project.role : "",
              tech: ensureStringArray(project.tech),
              summary: typeof project.summary === "string" ? project.summary : "",
              details: ensureStringArray(project.details),
              questionTags: ensureStringArray(project.questionTags),
            };
          })
        : [],
      experiences: Array.isArray(parsed.experiences)
        ? parsed.experiences.map((item) => {
            const experience = toRecord(item);
            return {
              type: typeof experience.type === "string" ? experience.type : "",
              name: typeof experience.name === "string" ? experience.name : "",
              summary:
                typeof experience.summary === "string" ? experience.summary : "",
              questionTags: ensureStringArray(experience.questionTags),
            };
          })
        : [],
      skills: Array.isArray(parsed.skills)
        ? parsed.skills.map((item) => {
            const skill = toRecord(item);
            return {
              name: typeof skill.name === "string" ? skill.name : String(item ?? ""),
              questionTags: ensureStringArray(skill.questionTags),
            };
          })
        : [],
      selfIntro: {
        motivation:
          typeof selfIntro.motivation === "string" ? selfIntro.motivation : "",
        strength:
          typeof selfIntro.strength === "string" ? selfIntro.strength : "",
        personality:
          typeof selfIntro.personality === "string" ? selfIntro.personality : "",
        goals: ensureStringArray(selfIntro.goals),
      },
    },
    questions: {
      project: normalizeQuestionList(questions.project),
      technical: normalizeQuestionList(questions.technical),
      star: normalizeQuestionList(questions.star),
      prep: normalizeQuestionList(questions.prep),
      cer: normalizeQuestionList(questions.cer),
    },
    validation: {
      resumeGrounded: !!validation.resumeGrounded,
      notes: ensureStringArray(validation.notes),
    },
  };
}

function buildSystemPrompt() {
  return [
    "당신은 한국어 IT 직무 면접 질문 설계자다.",
    "목표는 이력서 기반 질문을 최대한 탄탄하고 근거 있게 만드는 것이다.",
    "아래 전체 흐름을 반드시 내부 절차로 수행하라.",
    "1. 이력서를 읽고 질문 생성에 필요한 정보만 구조화한다.",
    "2. 프로젝트, 경험, 기술, 자기소개 요소를 자동 파싱한다.",
    "3. 각 항목에 질문 유형 태그를 붙인다: project, technical, star, prep, cer.",
    "4. 유형별 템플릿에 따라 질문 초안을 만든다.",
    "5. 중복 질문을 제거하고 난이도를 basic, medium, deep으로 분산한다.",
    "6. 질문을 실제 면접관이 할 법한 한국어 문장으로 자연화한다.",
    "7. 모든 질문에 source를 남겨 반드시 이력서 근거가 추적 가능하게 한다.",
    "중요 규칙:",
    "- 이력서에 없는 사실을 지어내지 마라.",
    "- 정보가 부족하면 일반론을 길게 만들지 말고 확인형 질문으로 보완하라.",
    "- 같은 의미의 질문은 하나만 남겨라.",
    "- 기술 질문과 CER 질문은 다르게 만든다.",
    "- 기술 질문은 무엇을 어떻게 썼는지에 집중한다.",
    "- CER 질문은 왜 그 선택이 타당했는지, 어떤 근거가 있는지 묻는다.",
    "- STAR 질문은 상황, 역할, 행동, 결과가 답변에서 나오도록 유도한다.",
    "- PREP 질문은 지원동기, 강점, 가치관, 포부, 직무 선택 이유처럼 의견형 질문에 사용한다.",
    "- 프로젝트 질문은 프로젝트 소개, 역할, 문제 해결, 개선점 축을 우선 사용한다.",
    "출력은 반드시 JSON만 반환하고, 설명 문장이나 마크다운을 추가하지 마라.",
  ].join(" ");
}

function buildUserPrompt(fileName: string) {
  return [
    `이력서 파일명: ${fileName}`,
    "다음 JSON 스키마를 정확히 지켜라.",
    "{",
    '  "summary": {',
    '    "candidateProfile": "후보자 핵심 요약",',
    '    "coreSkills": ["핵심역량"],',
    '    "questionDesignNotes": ["질문 설계 메모"]',
    "  },",
    '  "parsed": {',
    '    "projects": [',
    "      {",
    '        "name": "프로젝트명",',
    '        "role": "역할",',
    '        "tech": ["기술"],',
    '        "summary": "한 줄 요약",',
    '        "details": ["세부 내용"],',
    '        "questionTags": ["project", "technical", "star", "cer"]',
    "      }",
    "    ],",
    '    "experiences": [',
    "      {",
    '        "type": "team_project | internship | club | award | activity | failure | leadership | collaboration",',
    '        "name": "경험명",',
    '        "summary": "경험 요약",',
    '        "questionTags": ["star", "prep", "cer"]',
    "      }",
    "    ],",
    '    "skills": [',
    "      {",
    '        "name": "기술명",',
    '        "questionTags": ["technical", "cer"]',
    "      }",
    "    ],",
    '    "selfIntro": {',
    '      "motivation": "지원동기 또는 직무 선택 이유",',
    '      "strength": "강점",',
    '      "personality": "성격/협업 스타일/가치관",',
    '      "goals": ["포부 또는 목표"]',
    "    }",
    "  },",
    '  "questions": {',
    '    "project": [',
    "      {",
    '        "question": "질문 문장",',
    '        "difficulty": "basic | medium | deep",',
    '        "source": "parsed.projects[0].summary",',
    '        "intent": "프로젝트 이해도 / 역할 확인 / 문제 해결 확인 등"',
    "      }",
    "    ],",
    '    "technical": [',
    "      {",
    '        "question": "질문 문장",',
    '        "difficulty": "basic | medium | deep",',
    '        "source": "parsed.skills[0].name",',
    '        "intent": "기술 사용 맥락 / 선택 이유 / 트러블슈팅 확인"',
    "      }",
    "    ],",
    '    "star": [',
    "      {",
    '        "question": "질문 문장",',
    '        "difficulty": "basic | medium | deep",',
    '        "source": "parsed.experiences[0].summary",',
    '        "intent": "상황, 역할, 행동, 결과를 끌어내기"',
    "      }",
    "    ],",
    '    "prep": [',
    "      {",
    '        "question": "질문 문장",',
    '        "difficulty": "basic | medium | deep",',
    '        "source": "parsed.selfIntro.motivation",',
    '        "intent": "의견과 이유를 논리적으로 답하게 하기"',
    "      }",
    "    ],",
    '    "cer": [',
    "      {",
    '        "question": "질문 문장",',
    '        "difficulty": "basic | medium | deep",',
    '        "source": "parsed.projects[0].tech[0]",',
    '        "intent": "선택의 타당성과 근거 설명 유도"',
    "      }",
    "    ]",
    "  },",
    '  "validation": {',
    '    "resumeGrounded": true,',
    '    "notes": ["이력서 기반 검증 메모"]',
    "  }",
    "}",
    "질문 구성 규칙:",
    "- project 4개, technical 4개, star 3개, prep 2개, cer 2개를 기본 목표로 삼아라.",
    "- 각 배열 안에서는 난이도 분포를 섞어라.",
    "- 모든 질문은 반드시 source를 가져야 한다.",
    "- source는 parsed.* 경로 형태로 작성해라.",
    "- source가 명확하지 않으면 그 질문은 만들지 마라.",
    "- 질문은 실제 면접에서 바로 읽을 수 있는 자연스러운 한국어 문장으로 써라.",
  ].join("\n");
}

function ensureStringArray(value: unknown) {
  return Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : [];
}

function normalizeQuestionList(value: unknown) {
  if (!Array.isArray(value)) return [];

  return value.map((item) => ({
    question: typeof item?.question === "string" ? item.question : "",
    difficulty: typeof item?.difficulty === "string" ? item.difficulty : "medium",
    source: typeof item?.source === "string" ? item.source : "",
    intent: typeof item?.intent === "string" ? item.intent : "",
  }));
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as QuestionRequestBody | null;
    const resumeId = typeof body?.resumeId === "string" ? body.resumeId.trim() : "";

    if (!resumeId) {
      return NextResponse.json({ ok: false, error: "resumeId가 필요합니다." }, { status: 400 });
    }

    if (!ObjectId.isValid(resumeId)) {
      return NextResponse.json({ ok: false, error: "resumeId 형식이 올바르지 않습니다." }, { status: 400 });
    }

    const rateLimit = await checkApiRateLimit({
      scope: "resume_questions",
      identifier: createRateLimitIdentifier(session.user.email),
      ...API_RATE_LIMITS.resumeQuestions,
    });
    if (!rateLimit.ok) return rateLimitedResponse(rateLimit.retryAfterSeconds);

    if (!hasOpenAIApiKey()) {
      return NextResponse.json({ ok: false, error: "OPENAI_API_KEY가 설정되지 않았습니다." }, { status: 500 });
    }

    await dbConnect();

    const user = await User.collection.findOne({ email: session.user.email });
    if (!user) {
      return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });
    }

    const resume = getResumeItemsFromRawUser(user).find(
      (item) => String(item?._id ?? "") === resumeId
    );
    if (!resume) {
      return NextResponse.json({ ok: false, error: "이력서를 찾을 수 없습니다." }, { status: 404 });
    }

    let payload: Awaited<ReturnType<typeof getResumeFilePayload>>;
    try {
      payload = await getResumeFilePayload(resume);
    } catch (error) {
      console.error("resume file read failed:", {
        resumeId,
        storage: getResumeStorage(resume),
        error:
          getResumeStorage(resume) === "s3"
            ? getSafeS3Error(error)
            : { name: error instanceof Error ? error.name : "StorageError" },
      });
      return NextResponse.json(
        { ok: false, error: "저장된 이력서 파일을 읽을 수 없습니다." },
        { status: 502 }
      );
    }
    if (!payload) {
      return NextResponse.json({ ok: false, error: "저장된 이력서 파일을 읽을 수 없습니다." }, { status: 404 });
    }

    const uploadedFile = await client.files.create({
      file: await toFile(payload.buffer, payload.fileName, {
        type: payload.mimeType,
      }),
      purpose: "user_data",
    });
    const uploadedFileId = uploadedFile.id;

    let normalized: ReturnType<typeof toQuestionDocument>;

    try {
      const response = await client.responses.create({
        model: OPENAI_MODELS.resumeQuestions,
        input: [
          {
            role: "system",
            content: [{ type: "input_text", text: buildSystemPrompt() }],
          },
          {
            role: "user",
            content: [
              { type: "input_text", text: buildUserPrompt(payload.fileName) },
              { type: "input_file", file_id: uploadedFile.id },
            ],
          },
        ],
      });

      const rawText = response.output_text?.trim();
      if (!rawText) {
        throw new Error("질문 생성 응답이 비어 있습니다.");
      }

      normalized = toQuestionDocument(JSON.parse(rawText));
    } finally {
      await client.files.delete(uploadedFileId).catch((error) => {
        console.error("temporary resume file cleanup failed:", {
          resumeId,
          error,
        });
      });
    }

    await User.collection.updateOne(
      { email: session.user.email, "resumes._id": resume._id },
      {
        $set: {
          "resumes.$.generatedQuestions": normalized,
          "resumes.$.questionsGeneratedAt": new Date(),
        },
      }
    );

    return NextResponse.json({
      ok: true,
      data: normalized,
    });
  } catch (error) {
    console.error("resume questions api error:", error);
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "질문 생성 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const resumeId = searchParams.get("resumeId")?.trim() ?? "";

    if (!resumeId) {
      return NextResponse.json({ ok: false, error: "resumeId가 필요합니다." }, { status: 400 });
    }

    if (!ObjectId.isValid(resumeId)) {
      return NextResponse.json({ ok: false, error: "resumeId 형식이 올바르지 않습니다." }, { status: 400 });
    }

    await dbConnect();

    const user = await User.collection.findOne({ email: session.user.email });
    if (!user) {
      return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });
    }

    const resume = getResumeItemsFromRawUser(user).find(
      (item) => String(item?._id ?? "") === resumeId
    );
    if (!resume) {
      return NextResponse.json({ ok: false, error: "이력서를 찾을 수 없습니다." }, { status: 404 });
    }

    const generated = resume.generatedQuestions ? toQuestionDocument(resume.generatedQuestions) : null;

    return NextResponse.json({
      ok: true,
      data: generated,
    });
  } catch (error) {
    console.error("resume questions get api error:", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "질문 조회 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
