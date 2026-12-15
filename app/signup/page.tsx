"use client";

import Image from "next/image";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ResultPreview } from "../_landing/ProductPreviews";
import landingStyles from "../_landing/landing.module.css";
import styles from "../login/login.module.css";
import signupStyles from "./signup.module.css";
import { getPostLoginTarget, withPostLoginTarget } from "@/lib/auth/onboarding-policy";
import logo from "../assets/main_icon/logo.png";
import { validateSignupInput } from "@/lib/auth/signup-validation";

export default function SignupPage() {
  const router = useRouter();

  const [returnTo, setReturnTo] = useState("/main");
  const afterLoginUrl = withPostLoginTarget("/auth/after-login", returnTo);
  useEffect(() => {
    setReturnTo(getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl")));
  }, []);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");

  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const onSignup = async () => {
    if (saving) return;
    setErrorMsg("");

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || !trimmedEmail || !pw || !pw2) {
      setErrorMsg("이름/이메일/비밀번호를 모두 입력해 주세요.");
      return;
    }

    if (pw.length < 6) {
      setErrorMsg("비밀번호는 6자 이상으로 입력해 주세요.");
      return;
    }

    if (pw !== pw2) {
      setErrorMsg("비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    if (!validateSignupInput({ name: trimmedName, email: trimmedEmail, password: pw })) {
      setErrorMsg("이름은 100자 이하, 이메일은 올바른 형식, 비밀번호는 UTF-8 72바이트 이하로 입력해 주세요.");
      return;
    }

    try {
      setSaving(true);

      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          password: pw,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error ?? "회원가입에 실패했습니다.");
        return;
      }

      // 회원가입 성공 → 약관 동의 페이지
      const loginResult = await signIn("credentials", {
        email: trimmedEmail,
        password: pw,
        redirect: false,
        callbackUrl: afterLoginUrl,
      });

      if (!loginResult || loginResult.error) {
        router.replace(withPostLoginTarget("/login", returnTo));
        return;
      }

      window.location.href = loginResult.url ?? afterLoginUrl;

    } catch {
      setErrorMsg("네트워크 오류로 회원가입에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className={`${landingStyles.site} ${styles.page}`}>
      <aside className={styles.brandPanel} aria-label="RE:VIEW 서비스 소개">
        <Link href="/" className={`${landingStyles.brand} ${styles.brandLink}`} aria-label="RE:VIEW 홈으로">
          <Image src={logo} alt="" width={32} height={32} priority /><span>RE:VIEW</span>
        </Link>
        <div className={styles.brandContent}>
          <h2>연습할수록 성장하는 면접,<br /><span>RE:VIEW</span>와 함께하세요.</h2>
          <p>실전처럼 연습하고, AI 분석으로 부족한 부분을 확인하세요. 쌓여가는 면접 기록이 더 나은 답변을 만드는 시작이 됩니다.</p>
          <div className={styles.preview}><ResultPreview /></div>
        </div>
        <p className={styles.brandFooter}>AI 기반 모의면접 연습 플랫폼 · RE:VIEW</p>
      </aside>
      <section className={styles.formPanel} aria-labelledby="signup-title">
        <div className={styles.formContent}>
          <Link href="/" className={`${landingStyles.brand} ${styles.mobileBrand}`} aria-label="RE:VIEW 홈으로">
            <Image src={logo} alt="" width={32} height={32} priority /><span>RE:VIEW</span>
          </Link>
          <header className={styles.formHeading}>
            <h1 id="signup-title">RE:VIEW와 함께 시작해 보세요.</h1>
            <p>계정을 만들고 나에게 맞는 AI 면접 연습을 시작하세요.</p>
          </header>
          <form className={`${styles.form} ${signupStyles.form}`} aria-busy={saving}
            onSubmit={(event) => { event.preventDefault(); void onSignup(); }}>
            <Field id="name" label="이름" value={name} onChange={setName}
              placeholder="이름을 입력해 주세요" autoComplete="name" disabled={saving} errorMsg={errorMsg} />
            <Field id="email" label="이메일 주소" value={email} onChange={setEmail}
              placeholder="example@review.com" inputMode="email" autoComplete="email" disabled={saving} errorMsg={errorMsg} />
            <Field id="password" label="비밀번호" value={pw} onChange={setPw}
              placeholder="비밀번호를 입력해 주세요" type="password" autoComplete="new-password"
              hint="비밀번호는 6자 이상으로 입력해 주세요." disabled={saving} errorMsg={errorMsg} />
            <Field id="password-confirm" label="비밀번호 확인" value={pw2} onChange={setPw2}
              placeholder="비밀번호를 다시 입력해 주세요" type="password" autoComplete="new-password"
              disabled={saving} errorMsg={errorMsg} />
            {errorMsg && <p id="signup-error" role="alert" className={styles.error}>{errorMsg}</p>}
            <button type="submit" disabled={saving} className={`${styles.submit} ${signupStyles.submit}`}>
              {saving && <svg className={styles.spinner} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2" />
                <path d="M14 8A6 6 0 0 0 8 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>}
              <span>{saving ? "가입 처리 중..." : "회원가입"}</span>
            </button>
          </form>
          <p className={styles.signup}>이미 계정이 있으신가요?<Link href={withPostLoginTarget("/login", returnTo)}>로그인하기</Link></p>
        </div>
      </section>
    </main>
  );
}

function Field({
  id, label, value, onChange, placeholder, type = "text", inputMode, autoComplete, hint, disabled, errorMsg,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  type?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
  hint?: string;
  disabled: boolean;
  errorMsg: string;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === "password";
  const hasError = Boolean(errorMsg);

  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <div className={isPassword ? styles.passwordWrap : undefined}>
        <input id={id} name={id} value={value} onChange={(event) => onChange(event.target.value)}
          type={isPassword && showPassword ? "text" : type} inputMode={inputMode} autoComplete={autoComplete}
          disabled={disabled} className={`${styles.input} ${isPassword ? styles.passwordInput : ""}`}
          placeholder={placeholder} aria-invalid={hasError}
          aria-describedby={[hint ? `${id}-hint` : "", hasError ? "signup-error" : ""].filter(Boolean).join(" ") || undefined} />
        {isPassword && <button type="button" className={styles.eyeButton} disabled={disabled}
          aria-label={`${label} ${showPassword ? "숨기기" : "표시"}`} aria-pressed={showPassword} aria-controls={id}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            const input = event.currentTarget.previousElementSibling as HTMLInputElement;
            const start = input.selectionStart;
            const end = input.selectionEnd;
            setShowPassword((previous) => !previous);
            requestAnimationFrame(() => input.setSelectionRange(start, end));
          }}>
          <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            {showPassword ? <>
              <path d="M2.5 10C3.7 6.7 6.55 4.58 10 4.58C13.45 4.58 16.3 6.7 17.5 10C16.3 13.3 13.45 15.42 10 15.42C6.55 15.42 3.7 13.3 2.5 10Z" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="10" cy="10" r="2.7" stroke="currentColor" strokeWidth="1.6" />
            </> : <>
              <path d="M3.33 3.33L16.67 16.67" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M8.82 4.72C9.2 4.63 9.59 4.58 10 4.58C13.45 4.58 16.3 6.7 17.5 10C16.98 11.44 16.11 12.66 15.01 13.57M11.56 11.57C11.16 11.97 10.61 12.22 10 12.22C8.77 12.22 7.78 11.23 7.78 10C7.78 9.39 8.03 8.84 8.43 8.44M5.01 6.43C3.9 7.34 3.02 8.56 2.5 10C3.7 13.3 6.55 15.42 10 15.42C10.41 15.42 10.8 15.37 11.18 15.28" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </>}
          </svg>
        </button>}
      </div>
      {hint && <p id={`${id}-hint`} className={signupStyles.hint}>{hint}</p>}
    </div>
  );
}
