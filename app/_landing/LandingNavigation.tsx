"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type ReactNode, type MouseEvent } from "react";
import { useSession } from "next-auth/react";
import { getPostLoginPath } from "@/lib/auth/onboarding-policy";
import logo from "../assets/main_icon/logo.png";
import styles from "./landing.module.css";

function useStartDestination(signup = false) {
  const { data: session, status } = useSession();
  return status === "authenticated"
    ? getPostLoginPath(session as { requiresTermsAcceptance?: boolean; onboardingCompleted?: boolean })
    : signup ? "/signup" : "/login";
}

export function LandingStartLink({ children, className }: { children: ReactNode; className?: string }) {
  return <Link href={useStartDestination()} className={className}>{children}</Link>;
}

function scrollToSection(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = document.getElementById(href.slice(1));
  if (!target) return;
  event.preventDefault();
  window.history.replaceState(null, "", href);
  target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  const heading = target.querySelector<HTMLElement>("h1, h2");
  if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus({ preventScroll: true }); }
}

export function SectionLink({ href, children, className }: { href: `#${string}`; children: ReactNode; className?: string }) {
  return <a href={href} className={className} onClick={event => scrollToSection(event, href)}>{children}</a>;
}

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const destination = useStartDestination(true);
  const { status } = useSession();
  const authenticated = status === "authenticated";
  const links = [["#about", "서비스 소개"], ["#features", "주요 기능"], ["#how-it-works", "이용 방법"]] as const;
  return (
    <header className={styles.header} onKeyDown={event => { if (event.key === "Escape" && open) { setOpen(false); menuButton.current?.focus(); } }}>
      <div className={`${styles.container} ${styles.headerInner}`}>
        <Link href="/" className={styles.brand} aria-label="RE:VIEW 홈"><Image src={logo} alt="" width={32} height={32} priority /><span>RE:VIEW</span></Link>
        <nav className={styles.desktopNav} aria-label="서비스 안내">{links.map(([href, label]) => <SectionLink key={href} href={href}>{label}</SectionLink>)}</nav>
        <div className={styles.headerActions}>{!authenticated && <Link href="/login" className={styles.loginLink}>로그인</Link>}<Link href={destination} className={styles.primaryButton}>{authenticated ? "내 대시보드" : "무료로 시작하기"}</Link></div>
        <button ref={menuButton} type="button" className={styles.menuButton} aria-expanded={open} aria-controls="landing-mobile-menu" aria-label={open ? "메뉴 닫기" : "메뉴 열기"} onClick={() => setOpen(!open)}><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{open ? <path d="m6 6 12 12M6 18 18 6" /> : <path d="M4 6h16M4 12h16M4 18h16" />}</svg></button>
      </div>
      <nav id="landing-mobile-menu" className={styles.mobileNav} hidden={!open} aria-label="모바일 서비스 안내">
        {links.map(([href, label]) => <a key={href} href={href} onClick={event => { setOpen(false); scrollToSection(event, href); }}>{label}</a>)}
        {!authenticated && <Link href="/login" onClick={() => setOpen(false)}>로그인</Link>}
        <Link href={destination} className={styles.primaryButton} onClick={() => setOpen(false)}>{authenticated ? "내 대시보드" : "무료로 시작하기"}</Link>
      </nav>
    </header>
  );
}
