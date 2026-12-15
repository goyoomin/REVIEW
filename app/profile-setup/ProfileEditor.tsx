"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import UserAvatar from "../components/UserAvatar";
import { useSession } from "next-auth/react";
import DashboardLayout from "../components/DashboardLayout";
import { accountDisplayEmail, accountDisplayName } from "@/lib/auth/internal-account-email";
import { PROFILE_JOB_LABELS, PROFILE_JOB_DETAILS_BY_JOB, PROFILE_JOB_DETAIL_LABELS, PROFILE_LEVEL_LABELS, PROFILE_CONCERN_LABELS, PROFILE_EDUCATION_LABELS, PROFILE_GRADUATION_LABELS } from "@/lib/profile-labels";
import { PROFILE_SAVE_ERROR } from "@/lib/auth/profile-validation";
import { isSavedProfileSession, PROFILE_SESSION_WARNING } from "@/lib/auth/profile-session";
import { profileDraftSnapshot, type ProfileDraft } from "@/lib/auth/profile-draft";
import ProfileLeaveGuard from "./ProfileLeaveGuard";
import ConcernPractice from "./ConcernPractice";
import styles from "./profile.module.css";

type Chip = { key: string; label: string };
type Option = { value: string; label: string };
type ProfileStatsResponse = {
  ok: boolean;
  totalCount?: number;
  avgScore?: number | null;
  measuredCount?: number;
  error?: string;
};

const EMPTY_PROFILE_SNAPSHOT = profileDraftSnapshot({
  job: "",
  level: "",
  selectedConcerns: [],
  jobDetail: "",
  targetCompany: "",
  educationLevel: "",
  graduationStatus: "",
  major: "",
});

export default function ProfileEditor() {
  const { data: session, status, update } = useSession();

  const [job, setJob] = useState("");
  const [level, setLevel] = useState("");
  const [selectedConcerns, setSelectedConcerns] = useState<string[]>([]);
  const [savedConcerns, setSavedConcerns] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [jobDetail, setJobDetail] = useState("");
  const [targetCompany, setTargetCompany] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [graduationStatus, setGraduationStatus] = useState("");
  const [major, setMajor] = useState("");
  const [savedEducation, setSavedEducation] = useState({ educationLevel: "", graduationStatus: "", major: "" });

  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const loadedRef = useRef(false);
  const lastSavedRef = useRef<string>("");
  const lastSavedDraft = useRef<ProfileDraft | null>(null);
  const loadedProfileKey = useRef("");
  const submitting = useRef(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveError, setSaveError] = useState("");
  const [sessionWarning, setSessionWarning] = useState("");

  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [measuredCount, setMeasuredCount] = useState<number | null>(null);
  const [avgScore, setAvgScore] = useState<number | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [statsAttempt, setStatsAttempt] = useState(0);

  const concernChips: Chip[] = useMemo(
    () => Object.entries(PROFILE_CONCERN_LABELS).map(([key, label]) => ({ key, label })),
    []
  );

  const jobOptions: Option[] = useMemo(
    () => [{ value: "", label: "선택하세요" }, ...Object.entries(PROFILE_JOB_LABELS).map(([value, label]) => ({ value, label }))],
    []
  );

  const detailOptions: Option[] = [
    { value: "", label: "선택하세요" },
    ...(PROFILE_JOB_DETAILS_BY_JOB[job] ?? []).map(value => ({
      value, label: value === "pm" ? "서비스 기획자 (PM/PO)" : PROFILE_JOB_DETAIL_LABELS[value],
    })),
  ];
  // Display and preserve untouched legacy data instead of silently clearing it.
  if (jobDetail && !detailOptions.some(option => option.value === jobDetail)) {
    detailOptions.push({ value: jobDetail, label: `${PROFILE_JOB_DETAIL_LABELS[jobDetail] ?? jobDetail} (기존 값)` });
  }

  const snapshot = useMemo(
    () =>
      profileDraftSnapshot({
        job,
        level,
        selectedConcerns: [...selectedConcerns].sort(),
        jobDetail,
        targetCompany,
        educationLevel,
        graduationStatus,
        major,
      }),
    [job, level, selectedConcerns, jobDetail, targetCompany, educationLevel, graduationStatus, major]
  );

  useEffect(() => {
    if (!loadedRef.current) return;
    const isDirty = snapshot !== lastSavedRef.current;
    setDirty(isDirty);
    if (isDirty) {
      setSaved(false);
      setSaveError("");
      setSessionWarning("");
    }
  }, [snapshot]);

  useEffect(() => {
    if (status === "loading") return;

    if (status === "unauthenticated") {
      loadedRef.current = true;
      lastSavedRef.current = EMPTY_PROFILE_SNAPSHOT;
      setDirty(false);
      setSaved(false);
      setProfileLoading(false);
      return;
    }

    const loadKey = `${session?.user?.email ?? ""}:${loadAttempt}`;
    if (loadedRef.current && loadedProfileKey.current === loadKey) return;
    const controller = new AbortController();
    loadedRef.current = false;
    setProfileLoading(true);
    setProfileError("");
    const run = async () => {
      try {
        const res = await fetch("/api/users/profile", { method: "GET", cache: "no-store", signal: controller.signal });
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;

        if (!res.ok || !data?.ok) {
          throw new Error("프로필 정보를 불러오지 못했습니다. 다시 시도해 주세요.");
        }

        const p = data.profile ?? {};
        const loadedJob = p.job ?? "";
        const loadedLevel = p.level ?? "";
        const loadedConcerns = Array.isArray(p.concerns) ? p.concerns : [];
        const loadedJobDetail = p.jobDetail ?? "";
        const loadedTarget = p.targetCompany ?? "";
        const loadedEducation = {
          educationLevel: typeof p.educationLevel === "string" ? p.educationLevel : "",
          graduationStatus: typeof p.graduationStatus === "string" ? p.graduationStatus : "",
          major: typeof p.major === "string" ? p.major : "",
        };

        setJob(loadedJob);
        setLevel(loadedLevel);
        setSelectedConcerns(loadedConcerns);
        setSavedConcerns([...loadedConcerns]);
        setJobDetail(loadedJobDetail);
        setTargetCompany(loadedTarget);
        setEducationLevel(loadedEducation.educationLevel);
        setGraduationStatus(loadedEducation.graduationStatus);
        setMajor(loadedEducation.major);
        setSavedEducation(loadedEducation);

        const loadedDraft = {
          job: loadedJob,
          level: loadedLevel,
          selectedConcerns: [...loadedConcerns].sort(),
          jobDetail: loadedJobDetail,
          targetCompany: loadedTarget,
          ...loadedEducation,
        };

        lastSavedDraft.current = loadedDraft;
        lastSavedRef.current = profileDraftSnapshot(loadedDraft);
        loadedRef.current = true;
        loadedProfileKey.current = loadKey;
        setDirty(false);
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error(e);
        setProfileError("프로필 정보를 불러오지 못했습니다. 다시 시도해 주세요.");
      } finally {
        if (!controller.signal.aborted) setProfileLoading(false);
      }
    };

    run();
    return () => controller.abort();
  }, [session?.user?.email, status, loadAttempt]);

  useEffect(() => {
    if (status !== "authenticated") return;

    const controller = new AbortController();
    setStatsLoading(true);
    setStatsError(false);
    const fetchStats = async () => {
      try {
        const res = await fetch("/api/profile/stats", { method: "GET", cache: "no-store", signal: controller.signal });
        const data = (await res.json().catch(() => null)) as ProfileStatsResponse | null;
        if (controller.signal.aborted) return;

        if (!res.ok || !data?.ok) {
          throw new Error("StatsLoadFailed");
        }

        setMeasuredCount(typeof data.measuredCount === "number" ? data.measuredCount : null);
        setTotalCount(typeof data.totalCount === "number" ? data.totalCount : null);
        setAvgScore(typeof data.avgScore === "number" ? data.avgScore : null);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error(error);
        setTotalCount(null);
        setAvgScore(null);
        setStatsError(true);
      } finally {
        if (!controller.signal.aborted) setStatsLoading(false);
      }
    };

    fetchStats();
    return () => controller.abort();
  }, [status, statsAttempt]);

  const toggleConcern = (key: string) => {
    setSelectedConcerns((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const canSave = job !== "" && level !== "";
  const canClickSave = canSave && dirty && !saving && !profileLoading && !profileError && status === "authenticated";

  const onSave = async () => {
    if (submitting.current) return;
    if (!canClickSave) return;
    if (!session) {
      setSaveError("로그인이 필요합니다.");
      return;
    }

    submitting.current = true;
    setSaveError("");
    setSessionWarning("");
    try {
      setSaving(true);

      const res = await fetch("/api/users/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job,
          level,
          concerns: selectedConcerns,
          jobDetail,
          targetCompany,
          // Omit untouched academic fields so legacy values remain stored as-is.
          ...(educationLevel !== savedEducation.educationLevel ? { educationLevel } : {}),
          ...(graduationStatus !== savedEducation.graduationStatus ? { graduationStatus } : {}),
          ...(major !== savedEducation.major ? { major } : {}),
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok !== true) {
        setSaveError(res.status === 400 && typeof data?.error === "string" ? data.error : PROFILE_SAVE_ERROR);
        return;
      }

      const profile = data.profile ?? {};
      const committedJob = profile.job ?? job;
      const committedLevel = profile.level ?? level;
      const committedConcerns: string[] = Array.isArray(profile.concerns) ? profile.concerns : selectedConcerns;
      const committedDetail = profile.jobDetail ?? jobDetail;
      const committedTarget = profile.targetCompany ?? targetCompany;
      const committedEducation = {
        educationLevel: profile.educationLevel ?? educationLevel,
        graduationStatus: profile.graduationStatus ?? graduationStatus,
        major: profile.major ?? major,
      };
      setJob(committedJob);
      setLevel(committedLevel);
      setSelectedConcerns(committedConcerns);
      setSavedConcerns([...committedConcerns]);
      setJobDetail(committedDetail);
      setTargetCompany(committedTarget);
      setEducationLevel(committedEducation.educationLevel);
      setGraduationStatus(committedEducation.graduationStatus);
      setMajor(committedEducation.major);
      setSavedEducation(committedEducation);
      const committedDraft = { job: committedJob, level: committedLevel, selectedConcerns: committedConcerns, jobDetail: committedDetail, targetCompany: committedTarget, ...committedEducation };
      lastSavedDraft.current = committedDraft;
      lastSavedRef.current = profileDraftSnapshot(committedDraft);
      setSaved(true);
      setDirty(false);
      try {
        const refreshed = await update();
        const expectedUserId = (session.user as { id?: string } | undefined)?.id;
        if (!isSavedProfileSession(refreshed, expectedUserId)) setSessionWarning(PROFILE_SESSION_WARNING);
      } catch {
        setSessionWarning(PROFILE_SESSION_WARNING);
      }


    } catch (e) {
      console.error(e);
      setSaveError(PROFILE_SAVE_ERROR);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const discardChanges = () => {
    const previous = lastSavedDraft.current;
    if (!previous) return;
    setJob(previous.job);
    setLevel(previous.level);
    setSelectedConcerns([...previous.selectedConcerns]);
    setJobDetail(previous.jobDetail);
    setTargetCompany(previous.targetCompany);
    setEducationLevel(previous.educationLevel);
    setGraduationStatus(previous.graduationStatus);
    setMajor(previous.major);
    setSaveError("");
    setSaved(false);
    setDirty(false);
  };

  const displayName = accountDisplayName(session?.user?.name, session?.user?.email);
  const displayEmail = accountDisplayEmail(session?.user?.email);

  const image = session?.user?.image;
  const formDisabled = profileLoading || Boolean(profileError) || saving || status !== "authenticated";
  const saveStatus = saving ? "저장 중..."
    : profileLoading ? "프로필을 불러오고 있습니다."
    : profileError ? "프로필을 다시 불러온 뒤 수정할 수 있습니다."
    : saved && !dirty ? "변경사항이 저장되었습니다."
    : dirty ? !canSave ? "직군과 경력/레벨을 선택해 주세요." : "저장하지 않은 변경사항이 있습니다."
    : "변경사항 없음";

  return (
    <ProfileLeaveGuard dirty={dirty && !profileLoading && !profileError} saving={saving} onDiscard={discardChanges}>
    <DashboardLayout active="profile">
      <div className={`page-container page-container--dashboard ${styles.page}`}>
        <header className={styles.header}>
          <h1>마이페이지</h1>
          <p className={styles.note}>내 계정과 면접 준비 정보를 한곳에서 관리하세요.</p>
        </header>

        <section className={styles.profile} aria-labelledby="account-title">
          <h2 id="account-title" className={styles.sectionTitle}>계정 정보</h2>
          <div className={styles.profileRow}>
            <div className={styles.identity}>
              <UserAvatar image={image} name={displayName} size="profile" />
              <div><h2 id="profile-name">{displayName}</h2><p className={styles.email}>{displayEmail}</p></div>
            </div>
            <button type="button" className={styles.secondary} onClick={() => {
              const settings = document.getElementById("profile-settings");
              settings?.scrollIntoView({ behavior: "smooth", block: "start" });
              (document.getElementById("profile-job") as HTMLSelectElement | null)?.focus({ preventScroll: true });
            }}>준비 정보 수정</button>
          </div>
        </section>

        <section className={styles.activity} aria-labelledby="activity-title">
          <h2 id="activity-title" className={styles.sectionTitle}>나의 면접 활동</h2>
          <dl className={styles.stats} aria-label="면접 연습 통계" aria-busy={statsLoading}>
            <div><dt>총 연습 횟수</dt><dd><span className={styles.statValue}>{statsLoading || statsError ? "—" : totalCount ?? "—"}{!statsLoading && !statsError && totalCount !== null ? <small>회</small> : null}</span><span className={styles.statNote}>실시간 면접·업로드 전체 기록 기준</span></dd></div>
            <div><dt>평균 점수</dt><dd><span className={styles.statValue}>{statsLoading || statsError ? "—" : avgScore === null ? "미측정" : <>{avgScore}<small>점</small></>}</span><span className={styles.statNote}>전체 기록 중 저장된 유효 점수{measuredCount !== null && !statsLoading && !statsError ? ` ${measuredCount}회` : ""} 기준</span></dd></div>
          </dl>
          <p className={styles.statNote}>평균은 분석 대기·진행·실패 및 점수가 없는 기록을 제외합니다. 부분 분석 기록도 저장된 유효 종합 점수가 있으면 포함합니다. 대시보드는 최근 5개 기록을 기준으로 집계하므로 평균이 다를 수 있습니다.</p>
          {!statsLoading && !statsError && totalCount === 0 ? <p className={styles.statNote}>면접을 연습하면 이곳에서 활동을 확인할 수 있어요.</p> : null}
          {statsError ? <div className={styles.statsError}><p role="alert">연습 통계를 불러오지 못했습니다.</p><button type="button" className={styles.textButton} onClick={() => setStatsAttempt(value => value + 1)}>통계 다시 불러오기</button></div> : null}
        </section>

        <form id="profile-settings" className={styles.settings} aria-labelledby="profile-settings-title" aria-describedby={saveError ? "profile-requirements profile-save-error" : "profile-requirements"} aria-busy={profileLoading || saving} onSubmit={event => { event.preventDefault(); void onSave(); }}>
          <h2 id="profile-settings-title">면접 준비 설정</h2>
          <p className={styles.note}>지원 직무와 현재 고민을 설정해 나에게 맞는 면접 연습을 준비하세요.</p>
          <p className={styles.note} id="profile-requirements">지원 직군과 경력/레벨을 선택해 주세요. 세부 직무, 목표 기업과 현재 고민은 선택 항목입니다.</p>
          {profileError ? <div className={styles.loadError}><p className={styles.error} role="alert">{profileError}</p><button type="button" className={styles.textButton} onClick={() => setLoadAttempt(value => value + 1)}>프로필 다시 불러오기</button></div> : null}
          <fieldset disabled={formDisabled}>
            <legend className="sr-only">면접 준비 프로필 설정</legend>
            <section className={styles.formSection} aria-labelledby="support-title">
              <div className={styles.groupTitle}><h3 id="support-title">지원 정보</h3><p id="support-hint">준비 중인 직무와 경력을 설정하세요.</p></div>
              <div className={styles.fields}>
                <div className={styles.field}>
                  <label htmlFor="profile-job">지원 직군</label>
                  <select id="profile-job" value={job} required aria-describedby="support-hint profile-requirements" aria-invalid={dirty && !job ? true : undefined} onChange={event => { setJob(event.target.value); setJobDetail(""); }}>
                    {jobOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="profile-job-detail">세부 직무<span>선택</span></label>
                  <select id="profile-job-detail" value={jobDetail} onChange={event => setJobDetail(event.target.value)}>
                    {detailOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="profile-level">경력/레벨</label>
                  <select id="profile-level" value={level} required aria-describedby="profile-requirements" aria-invalid={dirty && !level ? true : undefined} onChange={event => setLevel(event.target.value)}>
                    <option value="">선택하세요</option>
                    {Object.entries(PROFILE_LEVEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
              </div>
            </section>
            <section className={styles.formSection} aria-labelledby="education-title">
              <div className={styles.groupTitle}><h3 id="education-title">학업 정보</h3><p id="education-hint">학력과 전공 정보를 확인하고 수정할 수 있습니다.</p><p>기존 사용자도 입력 없이 저장할 수 있습니다.</p></div>
              <div className={styles.fields}>
                <div className={styles.field}>
                  <label htmlFor="profile-education">학교 유형<span>선택</span></label>
                  <select id="profile-education" value={educationLevel} aria-describedby="education-hint" onChange={event => setEducationLevel(event.target.value)}>
                    <option value="">선택해주세요</option>
                    {Object.entries(PROFILE_EDUCATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    {savedEducation.educationLevel && !Object.hasOwn(PROFILE_EDUCATION_LABELS, savedEducation.educationLevel) ? <option value={savedEducation.educationLevel}>{savedEducation.educationLevel} (기존 값)</option> : null}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="profile-graduation">졸업 상태<span>선택</span></label>
                  <select id="profile-graduation" value={graduationStatus} aria-describedby="education-hint" onChange={event => setGraduationStatus(event.target.value)}>
                    <option value="">선택해주세요</option>
                    {Object.entries(PROFILE_GRADUATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    {savedEducation.graduationStatus && !Object.hasOwn(PROFILE_GRADUATION_LABELS, savedEducation.graduationStatus) ? <option value={savedEducation.graduationStatus}>{savedEducation.graduationStatus} (기존 값)</option> : null}
                  </select>
                </div>
                <div className={`${styles.field} ${styles.fullWidth}`}>
                  <label htmlFor="profile-major">전공<span>선택</span></label>
                  <input id="profile-major" value={major} onChange={event => setMajor(event.target.value)} maxLength={100} placeholder="예: 컴퓨터공학" />
                </div>
              </div>
            </section>
            <section className={styles.formSection} aria-labelledby="target-title">
              <div className={styles.groupTitle}><h3 id="target-title">목표 정보</h3><p>지원하거나 준비 중인 기업을 남겨 보세요.</p></div>
              <div className={`${styles.field} ${styles.target}`}><label htmlFor="profile-target">목표 기업<span>선택</span></label><input id="profile-target" value={targetCompany} onChange={event => setTargetCompany(event.target.value)} placeholder="예: 네이버, 카카오, 삼성전자" /></div>
            </section>
            <section className={styles.formSection} aria-labelledby="concerns-title">
              <div className={styles.groupTitle}><h3 id="concerns-title" tabIndex={-1}>현재 가장 고민되는 부분</h3><p id="concerns-hint">면접에서 우선 개선하고 싶은 부분을 선택해 주세요. 복수 선택할 수 있습니다.</p></div>
              <div>
                <div className={styles.concerns} role="group" aria-labelledby="concerns-title" aria-describedby="concerns-hint concerns-selection">
                  {concernChips.map(concern => {
                    const selected = selectedConcerns.includes(concern.key);
                    return <button type="button" key={concern.key} aria-pressed={selected} onClick={() => toggleConcern(concern.key)}>{selected ? <span aria-hidden="true">✓</span> : null}{concern.label}</button>;
                  })}
                </div>
                <p id="concerns-selection" className={styles.selectionNote}>{selectedConcerns.length}개 선택 · 선택하지 않고 저장할 수 있습니다.</p>
              </div>
            </section>
          </fieldset>
          <footer className={styles.saveBar}>
            <div>
              {saveError ? <p className={styles.error} id="profile-save-error" role="alert">저장하지 못했습니다. 다시 시도해 주세요.<br />{saveError}</p> : <p className={styles.saveStatus} data-saved={saved && !dirty} role="status" aria-live="polite">{saved && !dirty && !saving ? <span aria-hidden="true">✓</span> : null}{saveStatus}</p>}
            </div>
            <button type="submit" className={styles.primary} disabled={!canClickSave} aria-describedby={saveError ? "profile-save-error" : "profile-requirements"}>{saving ? "저장 중..." : dirty ? "변경사항 저장" : "변경사항 없음"}</button>
          </footer>
          {sessionWarning ? <p className={styles.warning} role="status">{sessionWarning}</p> : null}
        </form>

        <ConcernPractice concerns={savedConcerns} ready={!profileLoading && !profileError && status === "authenticated"} />

        <section className={styles.jobCta} aria-labelledby="job-prep-title">
          <div><h2 id="job-prep-title">채용공고 기반 면접 준비</h2><p className={styles.note}>관심 있는 채용공고를 불러와 직무와 경력에 맞는 면접을 준비하세요.</p></div>
          <Link href="/interview-prep/job-posting" className={styles.primary}>공고로 준비하기 →</Link>
        </section>
      </div>
    </DashboardLayout>
    </ProfileLeaveGuard>
  );
}
