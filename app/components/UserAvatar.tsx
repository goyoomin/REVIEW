"use client";

import Image from "next/image";
import { useState } from "react";
import { accountImageSource } from "@/lib/auth/internal-account-email";
import styles from "./user-avatar.module.css";

export default function UserAvatar({ image, name, size = "compact" }: { image?: string | null; name: string; size?: "compact" | "profile" }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const source = accountImageSource(image);
  return (
    <span className={`${styles.avatar} ${styles[size]}`}>
      {source && source !== failedSource ? (
        <Image src={source} alt={`${name}님의 프로필 사진`} width={64} height={64} unoptimized onError={() => setFailedSource(source)} />
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" role="img" aria-label={`${name}님의 기본 아바타`}>
          <circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" />
        </svg>
      )}
    </span>
  );
}
