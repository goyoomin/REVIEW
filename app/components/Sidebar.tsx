"use client";

import DirectionIcon from "./DirectionIcon";

import Image from "next/image";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { usePathname } from "next/navigation";
import UserAvatar from "./UserAvatar";

import logo from "../assets/main_icon/logo.png";

type ActiveKey = "main" | "upload" | "live" | "resume" | "jobs" | "record" | "profile";
type AuthStatus = "loading" | "authenticated" | "unauthenticated";

function DashboardIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="3" width="8" height="8" rx="2" stroke={color} strokeWidth="1.8" />
            <rect x="13" y="3" width="8" height="8" rx="2" stroke={color} strokeWidth="1.8" />
            <rect x="3" y="13" width="8" height="8" rx="2" stroke={color} strokeWidth="1.8" />
            <rect x="13" y="13" width="8" height="8" rx="2" stroke={color} strokeWidth="1.8" />
        </svg>
    );
}

function UploadNavIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 15V4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M8 8L12 4L16 8" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4 17V19C4 20.1046 4.89543 21 6 21H18C19.1046 21 20 20.1046 20 19V17" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function ResultsNavIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 20V14" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M8 20V10" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M12 20V6" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M16 20V12" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M20 20V8" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function UserNavIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="8" r="4" stroke={color} strokeWidth="1.8" />
            <path d="M4 20C4 17.2386 7.58172 15 12 15C16.4183 15 20 17.2386 20 20" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

export default function Sidebar({
    active,
    authStatus,
    userName,
    userEmail,
    userImage,
}: {
    active: ActiveKey;
    authStatus: AuthStatus;
    userName?: string;
    userEmail?: string;
    userImage?: string | null;
}) {
    const pathname = usePathname();

    const isLoggedIn = authStatus === "authenticated";
    const isLoading = authStatus === "loading";

    const displayName = isLoading
        ? "불러오는 중..."
        : isLoggedIn
            ? userName?.trim() || "면접자"
            : "게스트";

    const displayEmail = isLoading
        ? ""
        : isLoggedIn
            ? userEmail?.trim() || ""
            : "로그인이 필요합니다";

    const loginHref = `/login?callbackUrl=${encodeURIComponent(pathname || "/main")}`;
    const pageContainerKind =
        pathname === "/main"
            ? "dashboard"
            : pathname === "/jobs"
                ? "compact"
                : pathname === "/record/upload" ||
                    pathname?.startsWith("/record/upload/")
                    ? "upload"
                : pathname === "/resume" || pathname === "/profile-setup"
                    ? "compact"
                : pathname === "/interview-results"
                    ? "archive"
                    : pathname?.startsWith("/interview-results/")
                        ? "wide"
                        : pathname === "/record/live"
                            ? "live"
                            : "default";

    return (
        <>
        <header className="sticky top-0 z-50 border-b border-black/5 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-xl md:shadow-[0_4px_20px_rgba(15,23,42,0.06)]">
            <div className="page-header-shell page-layout-gutter" data-page-container={pageContainerKind}>
                <div className="flex h-14 items-center justify-between gap-1 md:justify-start xl:gap-3">
                    {/* 로고 */}
                    <Link
                        href="/main"
                        className="flex shrink-0 items-center gap-2.5 rounded-[12px] p-1 transition hover:opacity-80"
                    >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#E9FFF5]">
                            <Image
                                src={logo}
                                alt="logo"
                                width={32}
                                height={32}
                                className="rounded-[10px]"
                            />
                        </div>
                        <div className="text-[17px] font-extrabold tracking-[-0.02em] text-[#121212]">
                            RE:VIEW
                        </div>
                    </Link>

                    {/* 네비게이션 */}
                    <nav
                        aria-label="주요 메뉴"
                        className="desktop-navigation"
                    >
                        <SideItem
                            href="/main"
                            label="대시보드"
                            active={active === "main"}
                            icon={<DashboardIcon active={active === "main"} />}
                        />
                        <SideItem
                            href="/record/upload"
                            label="영상 업로드"
                            active={active === "upload"}
                            icon={<UploadNavIcon active={active === "upload"} />}
                        />
                        <SideItem
                            href="/record/live"
                            label="실시간 면접"
                            active={active === "live"}
                            icon={<LiveInterviewIcon active={active === "live"} />}
                        />
                        <SideItem
                            href="/resume"
                            label="이력서 관리"
                            active={active === "resume"}
                            icon={<ResumeIcon active={active === "resume"} />}
                        />
                        <SideItem
                            href="/jobs"
                            label="채용 정보"
                            active={active === "jobs"}
                            icon={<JobsIcon active={active === "jobs"} />}
                        />
                        <SideItem
                            href="/interview-results"
                            label="면접 결과"
                            active={active === "record"}
                            icon={<ResultsNavIcon active={active === "record"} />}
                        />
                        <SideItem
                            href="/profile-setup"
                            label="마이페이지"
                            active={active === "profile"}
                            icon={<UserNavIcon active={active === "profile"} />}
                        />
                    </nav>

                    {/* 계정 */}
                    <AccountControl
                        isLoggedIn={isLoggedIn}
                        isLoading={isLoading}
                        displayName={displayName}
                        displayEmail={displayEmail}
                        userImage={userImage}
                        loginHref={loginHref}
                    />
                </div>
            </div>

        </header>
        <MobileBottomNav active={active} />
        </>
    );
}

function MobileBottomNav({ active }: { active: ActiveKey }) {
    const moreActive = active === "resume" || active === "jobs" || active === "profile";

    return (
        <nav
            aria-label="모바일 주요 메뉴"
            className={`fixed inset-x-0 bottom-0 z-50 border-t border-black/5 bg-white/95 px-2 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl mobile-navigation`}
        >
            <div className="mx-auto grid max-w-[520px] grid-cols-5">
                <MobileNavItem
                    href="/main"
                    label="홈"
                    active={active === "main"}
                    icon={<DashboardIcon active={active === "main"} />}
                />
                <MobileNavItem
                    href="/record/upload"
                    label="업로드"
                    active={active === "upload"}
                    icon={<UploadNavIcon active={active === "upload"} />}
                />
                <MobileNavItem
                    href="/record/live"
                    label="실시간"
                    active={active === "live"}
                    icon={<LiveInterviewIcon active={active === "live"} />}
                />
                <MobileNavItem
                    href="/interview-results"
                    label="결과"
                    active={active === "record"}
                    icon={<ResultsNavIcon active={active === "record"} />}
                />
                <details className="group relative">
                    <summary
                        className={[
                            "flex min-h-[52px] cursor-pointer list-none flex-col items-center justify-center gap-1 rounded-[12px] text-[10px] font-bold transition",
                            moreActive ? "text-[#00A870]" : "text-black/45",
                        ].join(" ")}
                    >
                        <MoreIcon active={moreActive} />
                        <span>더보기</span>
                    </summary>
                    <div className="absolute bottom-[62px] right-0 w-[190px] overflow-hidden rounded-[18px] border border-black/5 bg-white p-2 shadow-[0_18px_48px_rgba(15,23,42,0.16)]">
                        <MobileMoreItem href="/resume" label="이력서 관리" active={active === "resume"} />
                        <MobileMoreItem href="/jobs" label="채용 정보" active={active === "jobs"} />
                        <MobileMoreItem href="/profile-setup" label="마이페이지" active={active === "profile"} />
                    </div>
                </details>
            </div>
        </nav>
    );
}

function MobileNavItem({
    href,
    label,
    active,
    icon,
}: {
    href: string;
    label: string;
    active: boolean;
    icon: React.ReactNode;
}) {
    return (
        <Link
            href={href}
            aria-current={active ? "page" : undefined}
            className={[
                "flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] text-[10px] font-bold transition active:scale-[0.97]",
                active ? "bg-[#EEFAF4] text-[#00A870]" : "text-black/45",
            ].join(" ")}
        >
            {icon}
            <span>{label}</span>
        </Link>
    );
}

function MobileMoreItem({ href, label, active }: { href: string; label: string; active: boolean }) {
    return (
        <Link
            href={href}
            aria-current={active ? "page" : undefined}
            className={[
                "flex items-center justify-between rounded-[12px] px-3 py-3 text-[13px] font-bold transition",
                active ? "bg-[#EEFAF4] text-[#00A870]" : "text-[#46534D] hover:bg-[#F4F7F6]",
            ].join(" ")}
        >
            {label}
            <DirectionIcon />
        </Link>
    );
}

function MoreIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";

    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="5" cy="12" r="1.5" fill={color} />
            <circle cx="12" cy="12" r="1.5" fill={color} />
            <circle cx="19" cy="12" r="1.5" fill={color} />
        </svg>
    );
}

function AccountControl({
    isLoggedIn,
    isLoading,
    displayName,
    displayEmail,
    userImage,
    loginHref,
}: {
    isLoggedIn: boolean;
    isLoading: boolean;
    displayName: string;
    displayEmail: string;
    userImage?: string | null;
    loginHref: string;
}) {
    if (isLoading) {
        return (
            <button
                disabled
                aria-label="loading"
                className="flex h-9 w-9 shrink-0 cursor-not-allowed items-center justify-center rounded-full border border-black/5 bg-[#F8FAF9] text-black/25"
            >
                <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeOpacity="0.25" />
                    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
            </button>
        );
    }

    if (!isLoggedIn) {
        return (
            <Link
                href={loginHref}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-black/5 bg-action-primary px-3 text-[13px] font-extrabold text-action-text shadow-[0_8px_18px_rgba(17,24,39,0.14)] transition active:scale-[0.98] xl:px-4 hover:bg-action-hover"
            >
                <LoginIcon />
                <span className="hidden xl:inline">로그인</span>
            </Link>
        );
    }

    return (
        <details className="group relative shrink-0">
            <summary aria-label={`${displayName} 계정 메뉴`} className="flex cursor-pointer list-none items-center gap-2 rounded-full border border-black/5 bg-[#F8FAF9] p-1.5 shadow-[0_4px_12px_rgba(15,23,42,0.05)] transition hover:bg-white xl:pr-3">
                <UserAvatar image={userImage} name={displayName} />
                <span className="hidden min-w-0 text-left xl:block">
                    <span className="block max-w-[132px] truncate text-[13px] font-extrabold leading-4 text-[#121212]">
                        {displayName}
                    </span>
                    <span className="block max-w-[132px] truncate text-[11px] leading-4 text-black/45">
                        {displayEmail}
                    </span>
                </span>
            </summary>

            <div className="absolute right-0 mt-2 w-[220px] overflow-hidden rounded-[14px] border border-black/5 bg-white shadow-[0_18px_44px_rgba(15,23,42,0.14)]">
                <div className="border-b border-black/5 px-4 py-3">
                    <div className="truncate text-[13px] font-extrabold text-[#111827]">{displayName}</div>
                    <div className="mt-0.5 truncate text-[12px] text-black/45">{displayEmail}</div>
                </div>
                <Link
                    href="/profile-setup"
                    className="block px-4 py-3 text-[13px] font-bold text-[#374151] transition hover:bg-[#F4F7F6]"
                >
                    마이페이지
                </Link>
                <button
                    onClick={() => signOut({ callbackUrl: "/" })}
                    className="flex w-full items-center gap-2 px-4 py-3 text-left text-[13px] font-bold text-[#374151] transition hover:bg-[#F4F7F6]"
                >
                    <LogoutIcon />
                    로그아웃
                </button>
            </div>
        </details>
    );
}

function SideItem({
    href,
    label,
    active,
    icon,
}: {
    href: string;
    label: string;
    active: boolean;
    icon: React.ReactNode;
}) {
    return (
        <Link
            href={href}
            aria-label={label}
            aria-current={active ? "page" : undefined}
            className={[
                "desktop-navigation__item",
                active
                    ? "bg-white text-[#00A870] shadow-[0_8px_18px_rgba(0,168,112,0.12)] ring-1 ring-[#BFECDD]"
                    : "text-black/55 hover:bg-[#EEF4F1] hover:text-[#111827]",
            ].join(" ")}
        >
            {icon}
            <span>{label}</span>
        </Link>
    );
}

function ResumeIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";

    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M8 3.5H13.5L18.5 8.5V19C18.5 20.1046 17.6046 21 16.5 21H8C6.89543 21 6 20.1046 6 19V5.5C6 4.39543 6.89543 3.5 8 3.5Z"
                stroke={color}
                strokeWidth="1.8"
                strokeLinejoin="round"
            />
            <path d="M13 4V8.5H17.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9 12H15.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M9 15.5H15.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function LiveInterviewIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";

    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect
                x="3.5"
                y="6.5"
                width="11"
                height="11"
                rx="2.2"
                stroke={color}
                strokeWidth="1.8"
            />
            <path
                d="M14.5 10L19.6 7.2C20.2 6.9 21 7.3 21 8V16C21 16.7 20.2 17.1 19.6 16.8L14.5 14"
                stroke={color}
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <circle cx="7.5" cy="10.5" r="1.4" fill={color} />
            <path d="M6.2 14H8.8" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function JobsIcon({ active }: { active: boolean }) {
    const color = active ? "#00BC7C" : "rgba(0,0,0,0.45)";

    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M8.5 7V5.8C8.5 4.80589 9.30589 4 10.3 4H13.7C14.6941 4 15.5 4.80589 15.5 5.8V7"
                stroke={color}
                strokeWidth="1.8"
                strokeLinecap="round"
            />
            <rect
                x="4"
                y="7"
                width="16"
                height="12"
                rx="2.2"
                stroke={color}
                strokeWidth="1.8"
            />
            <path d="M4.5 11.5H19.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <path d="M11 13H13" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function LogoutIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
                d="M10 17L15 12L10 7"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M15 12H4"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
            <path
                d="M14 4H18C19.1046 4 20 4.89543 20 6V18C20 19.1046 19.1046 20 18 20H14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
        </svg>
    );
}

function LoginIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
                d="M14 17L9 12L14 7"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M9 12H20"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
            <path
                d="M10 4H6C4.89543 4 4 4.89543 4 6V18C4 19.1046 4.89543 20 6 20H10"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
        </svg>
    );
}
