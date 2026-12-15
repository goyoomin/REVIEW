"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import styles from "./profile.module.css";

type Destination = { href: string } | { key: string };
type BrowserNavigation = EventTarget & { traverseTo: (key: string) => { finished: Promise<unknown> } };
type TraverseEvent = Event & {
  navigationType: string;
  hashChange: boolean;
  destination: { url: string; key: string; sameDocument: boolean };
};

export default function ProfileLeaveGuard({ dirty, saving, onDiscard, children }: { dirty: boolean; saving: boolean; onDiscard: () => void; children: ReactNode }) {
  const router = useRouter();
  const [destination, setDestination] = useState<Destination | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const approved = useRef(false);

  useEffect(() => {
    if (!dirty && !saving) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (approved.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, saving]);

  useEffect(() => {
    if (!dirty && !saving) return;
    const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
    if (!navigation) return;
    const onNavigate = (raw: Event) => {
      const event = raw as TraverseEvent;
      // Cancel before history commits, only where the browser permits it.
      // Never manufacture entries or roll back an already-fired popstate.
      if (approved.current) { approved.current = false; return; }
      if (event.navigationType !== "traverse" || !event.cancelable ||
          !event.destination.sameDocument || event.hashChange) return;
      const target = new URL(event.destination.url);
      if (target.origin !== location.origin || target.pathname === location.pathname) return;
      event.preventDefault();
      setDestination({ key: event.destination.key });
    };
    navigation.addEventListener("navigate", onNavigate);
    return () => navigation.removeEventListener("navigate", onNavigate);
  }, [dirty, saving]);

  useEffect(() => {
    if (destination && (dirty || saving)) dialog.current?.showModal();
    else dialog.current?.close();
  }, [destination, dirty, saving]);

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if ((!dirty && !saving) || approved.current || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download") ||
        (link.target && link.target !== "_self")) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !["http:", "https:"].includes(url.protocol) ||
        url.pathname === location.pathname) return;
    event.preventDefault();
    event.stopPropagation();
    setDestination({ href: url.pathname + url.search + url.hash });
  };

  const leave = () => {
    if (!destination || saving) return;
    onDiscard();
    dialog.current?.close();
    if ("href" in destination) router.push(destination.href);
    else {
      approved.current = true;
      const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
      navigation?.traverseTo(destination.key).finished.catch(() => {
        approved.current = false;
        setDestination(null);
      });
    }
  };

  return (
    <div onClickCapture={onClickCapture}>
      {children}
      <dialog ref={dialog} className={styles.leaveDialog} aria-labelledby="profile-leave-title" aria-describedby="profile-leave-description" onCancel={() => setDestination(null)} onClose={() => setDestination(null)}>
        <h2 id="profile-leave-title">{saving ? "저장 중입니다." : "변경사항을 저장하지 않았습니다."}</h2>
        <p id="profile-leave-description">{saving ? "저장이 끝난 뒤 이동해 주세요." : "저장하지 않은 설정이 있습니다. 이 페이지를 나가면 변경사항이 사라집니다."}</p>
        <div className={styles.leaveActions}>
          <button type="button" autoFocus className={styles.secondary} onClick={() => setDestination(null)}>{saving ? "확인" : "계속 수정하기"}</button>
          {!saving ? <button type="button" className={styles.primary} onClick={leave}>저장하지 않고 나가기</button> : null}
        </div>
      </dialog>
    </div>
  );
}
