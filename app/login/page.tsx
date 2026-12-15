"use client";

import Image from "next/image";
import Link from "next/link";
import { getProviders, signIn } from "next-auth/react";
import { useEffect, useState } from "react";

import { ResultPreview } from "../_landing/ProductPreviews";
import landingStyles from "../_landing/landing.module.css";
import styles from "./login.module.css";
import { getPostLoginTarget, withPostLoginTarget } from "@/lib/auth/onboarding-policy";
import logo from "../assets/main_icon/logo.png";

type SocialProvider = "kakao" | "naver" | "google";

const SOCIAL_PROVIDERS: SocialProvider[] = ["kakao", "naver", "google"];
const SOCIAL_PROVIDER_NAMES: Record<SocialProvider, string> = {
  kakao: "카카오",
  naver: "네이버",
  google: "구글",
};

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  CredentialsSignin: "이메일 또는 비밀번호가 올바르지 않습니다.",
  LoginRateLimited: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해주세요.",
  LoginServiceUnavailable: "로그인에 필요한 데이터베이스에 연결할 수 없습니다. 잠시 후 다시 시도해주세요. 문제가 계속되면 관리자에게 문의해주세요.",
  OAuthEmailRequired: "소셜 계정에서 이메일 정보를 확인할 수 없습니다. 이메일 제공 설정을 확인한 뒤 다시 시도해주세요.",
  OAuthAccountConflict:
    "이미 다른 로그인 방식으로 가입된 이메일입니다. 기존 로그인 방법을 이용해주세요.",
  AccessDenied: "소셜 로그인이 취소되었거나 허용되지 않았습니다.",
  OAuthSignin: "소셜 로그인 설정을 확인해주세요.",
  OAuthCallback: "소셜 로그인 처리 중 오류가 발생했습니다. 다시 시도해주세요.",
  Callback: "소셜 로그인 처리 중 오류가 발생했습니다. 다시 시도해주세요.",
  Configuration: "소셜 로그인 설정을 확인해주세요.",
  Default: "로그인 처리 중 오류가 발생했습니다. 다시 시도해주세요.",
};

type SocialLoginButtonProps = {
  label: string;
  icon: React.ReactNode;
  className: string;
  ariaLabel: string;
  isLoading: boolean;
  onClick: () => void;
};

function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={`${styles.spinner} ${className ?? ""}`}
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2" />
      <path
        d="M14 8A6 6 0 0 0 8 2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function EyeIcon({ open }: { open: boolean }) {
  if (open) {
    return (
      <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path
          d="M2.5 10C3.7 6.7 6.55 4.58 10 4.58C13.45 4.58 16.3 6.7 17.5 10C16.3 13.3 13.45 15.42 10 15.42C6.55 15.42 3.7 13.3 2.5 10Z"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <circle cx="10" cy="10" r="2.7" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }

  return (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M3.33 3.33L16.67 16.67"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M8.82 4.72C9.2 4.63 9.59 4.58 10 4.58C13.45 4.58 16.3 6.7 17.5 10C16.98 11.44 16.11 12.66 15.01 13.57M11.56 11.57C11.16 11.97 10.61 12.22 10 12.22C8.77 12.22 7.78 11.23 7.78 10C7.78 9.39 8.03 8.84 8.43 8.44M5.01 6.43C3.9 7.34 3.02 8.56 2.5 10C3.7 13.3 6.55 15.42 10 15.42C10.41 15.42 10.8 15.37 11.18 15.28"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SocialLoginButton({
  label,
  icon,
  className,
  ariaLabel,
  isLoading,
  onClick,
}: SocialLoginButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isLoading}
      aria-label={ariaLabel}
      className={`${styles.socialButton} ${className}`}
    >
      {isLoading ? <Spinner className="text-current" /> : icon}
      <span>{isLoading ? "로그인 중..." : label}</span>
    </button>
  );
}

export default function LoginPage() {
  const [returnTo, setReturnTo] = useState("/main");
  const afterLoginUrl = withPostLoginTarget("/auth/after-login", returnTo);
  useEffect(() => {
    setReturnTo(getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl")));
  }, []);

  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [keepLogin, setKeepLogin] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [socialLoading, setSocialLoading] = useState<SocialProvider | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [availableProviders, setAvailableProviders] = useState<SocialProvider[]>([]);

  useEffect(() => {
    let isActive = true;

    void getProviders()
      .then((providers) => {
        if (!isActive) return;
        setAvailableProviders(SOCIAL_PROVIDERS.filter((provider) => Boolean(providers?.[provider])));
      })
      .catch(() => {
        if (isActive) setAvailableProviders([]);
      });

    const errorCode = new URLSearchParams(window.location.search).get("error");
    if (errorCode) {
      setErrorMsg(OAUTH_ERROR_MESSAGES[errorCode] ?? OAUTH_ERROR_MESSAGES.Default);
    }

    return () => {
      isActive = false;
    };
  }, []);

  const hasError = Boolean(errorMsg);
  const isBusy = isSubmitting || socialLoading !== null;

  const onSubmit = async () => {
    if (isBusy) return;
    setErrorMsg("");

    const trimmedEmail = email.trim();
    const trimmedPw = pw;

    if (!trimmedEmail || !trimmedPw) {
      setErrorMsg("이메일과 비밀번호를 입력해 주세요.");
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await signIn("credentials", {
        email: trimmedEmail,
        password: trimmedPw,
        remember: keepLogin ? "1" : "0",
        redirect: false,
        callbackUrl: afterLoginUrl,
      });

      if (!res || res.error) {
        setErrorMsg(res?.error
          ? OAUTH_ERROR_MESSAGES[res.error] ?? OAUTH_ERROR_MESSAGES.LoginServiceUnavailable
          : OAUTH_ERROR_MESSAGES.LoginServiceUnavailable);
        return;
      }

      window.location.href = res.url ?? afterLoginUrl;
    } catch {
      setErrorMsg("로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSocialSignIn = async (
    provider: SocialProvider,
    options?: Record<string, string>,
  ) => {
    if (isBusy) return;
    setErrorMsg("");
    setSocialLoading(provider);

    try {
      if (!availableProviders.includes(provider)) {
        const providers = await getProviders();
        if (!providers) {
          setErrorMsg("로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.");
          return;
        }

        const refreshed = SOCIAL_PROVIDERS.filter((item) => Boolean(providers[item]));
        setAvailableProviders(refreshed);
        if (!refreshed.includes(provider)) {
          setErrorMsg(`${SOCIAL_PROVIDER_NAMES[provider]} 로그인이 현재 준비되지 않았습니다. 이메일 로그인을 이용해주세요.`);
          return;
        }
      }

      const authorizationParams = options;
      await signIn(provider, { callbackUrl: afterLoginUrl }, authorizationParams);
    } catch {
      setErrorMsg("로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.");
    } finally {
      setSocialLoading(null);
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
      <section className={styles.formPanel} aria-labelledby="login-title">
        <div className={styles.formContent}>
          <Link href="/" className={`${landingStyles.brand} ${styles.mobileBrand}`} aria-label="RE:VIEW 홈으로">
            <Image src={logo} alt="" width={32} height={32} priority /><span>RE:VIEW</span>
          </Link>
          <header className={styles.formHeading}>
            <h1 id="login-title">다시 오신 것을 환영합니다!</h1>
            <p>RE:VIEW에 로그인하고 면접 연습을 이어가세요.</p>
          </header>
          <form className={styles.form} onSubmit={(e) => e.preventDefault()} aria-busy={isBusy}>
            <div className={styles.field}>
              <label htmlFor="email">이메일 주소</label>
              <input id="email" name="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="example@review.com" inputMode="email" autoComplete="email" disabled={isBusy}
                className={styles.input} aria-invalid={hasError} aria-describedby={hasError ? "login-error" : undefined}
                onKeyDown={(e) => { if (e.key === "Enter") onSubmit(); }} />
            </div>
            <div className={styles.field}>
              <label htmlFor="password">비밀번호</label>
              <div className={styles.passwordWrap}>
                <input id="password" name="password" value={pw} onChange={(e) => setPw(e.target.value)}
                  type={showPassword ? "text" : "password"} placeholder="비밀번호를 입력해 주세요"
                  autoComplete="current-password" disabled={isBusy} className={`${styles.input} ${styles.passwordInput}`}
                  aria-invalid={hasError} aria-describedby={hasError ? "login-error" : undefined}
                  onKeyDown={(e) => { if (e.key === "Enter") onSubmit(); }} />
                <button type="button" aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 표시"}
                  aria-pressed={showPassword} aria-controls="password" onMouseDown={(e) => e.preventDefault()}
                  onClick={(event) => {
                    const input = event.currentTarget.previousElementSibling as HTMLInputElement;
                    const start = input.selectionStart;
                    const end = input.selectionEnd;
                    setShowPassword((prev) => !prev);
                    requestAnimationFrame(() => input.setSelectionRange(start, end));
                  }} disabled={isBusy} className={styles.eyeButton}>
                  <EyeIcon open={showPassword} />
                </button>
              </div>
            </div>
            {hasError && <p id="login-error" role="alert" className={styles.error}>{errorMsg}</p>}
            <label className={styles.remember}>
              <input type="checkbox" checked={keepLogin} onChange={(e) => setKeepLogin(e.target.checked)} disabled={isBusy} />
              <span>로그인 상태 유지</span>
            </label>
            <button type="button" onClick={onSubmit} disabled={isBusy} className={styles.submit}>
              {isSubmitting && <Spinner className="text-white" />}<span>{isSubmitting ? "로그인 중..." : "로그인"}</span>
            </button>
          </form>
          {availableProviders.length > 0 && <>
          <div className={styles.divider}>또는 간편 로그인</div>
          <div className={styles.socialButtons} style={{ gridTemplateColumns: `repeat(${availableProviders.length}, minmax(0, 1fr))` }}>
            {availableProviders.includes("kakao") && <SocialLoginButton
              label="Kakao"
              ariaLabel="카카오 로그인"
              isLoading={socialLoading === "kakao"}
              onClick={() => handleSocialSignIn("kakao")}
              className="bg-[#FEE500] text-[#191919] hover:bg-[#F5DD00]"
              icon={
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path
                    d="M10 3.33C6.13 3.33 3 5.77 3 8.78C3 10.72 4.29 12.42 6.24 13.4L5.45 16.29C5.38 16.54 5.67 16.74 5.89 16.59L9.36 14.25C9.57 14.27 9.78 14.28 10 14.28C13.87 14.28 17 11.84 17 8.83C17 5.77 13.87 3.33 10 3.33Z"
                    fill="currentColor"
                  />
                </svg>
              }
            />}

            {availableProviders.includes("naver") && <SocialLoginButton
              label="Naver"
              ariaLabel="네이버 로그인"
              isLoading={socialLoading === "naver"}
              onClick={() => handleSocialSignIn("naver")}
              className="bg-[#03C75A] text-white hover:bg-[#02B653]"
              icon={
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M5 4.5H8.6L12 9.47V4.5H15V15.5H11.4L8 10.53V15.5H5V4.5Z" fill="currentColor" />
                </svg>
              }
            />}

            {availableProviders.includes("google") && <SocialLoginButton
              label="Google"
              ariaLabel="구글 로그인"
              isLoading={socialLoading === "google"}
              onClick={() => handleSocialSignIn("google", { prompt: "select_account" })}
              className="border border-[#D8DFDC] bg-white text-[#202124] hover:bg-[#F8FAF9]"
              icon={
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                  <path
                    d="M16.35 9.2C16.35 8.65 16.3 8.13 16.21 7.62H9V10.58H13.12C12.94 11.53 12.4 12.34 11.59 12.88V14.8H14.06C15.51 13.47 16.35 11.51 16.35 9.2Z"
                    fill="#4285F4"
                  />
                  <path
                    d="M9 16.67C11.07 16.67 12.81 15.98 14.06 14.8L11.59 12.88C10.9 13.34 10.02 13.61 9 13.61C7 13.61 5.29 12.27 4.68 10.46H2.13V12.44C3.37 14.91 5.94 16.67 9 16.67Z"
                    fill="#34A853"
                  />
                  <path
                    d="M4.68 10.46C4.53 10 4.44 9.51 4.44 9C4.44 8.49 4.53 8 4.68 7.54V5.56H2.13C1.62 6.58 1.33 7.74 1.33 9C1.33 10.26 1.62 11.42 2.13 12.44L4.68 10.46Z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M9 4.39C10.11 4.39 11.11 4.77 11.9 5.51L14.12 3.29C12.81 2.07 11.07 1.33 9 1.33C5.94 1.33 3.37 3.09 2.13 5.56L4.68 7.54C5.29 5.73 7 4.39 9 4.39Z"
                    fill="#EA4335"
                  />
                </svg>
              }
            />}

          </div>
          </>}
          <p className={styles.signup}>아직 계정이 없으신가요?<Link href={withPostLoginTarget("/signup", returnTo)}>회원가입</Link></p>
        </div>
      </section>
    </main>
  );
}
