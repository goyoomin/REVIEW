"use client";

import { usePathname } from "next/navigation";

import type { ReactNode } from "react";

export const PAGE_HEADER_ROUTES = [
  "/record/live",
  "/resume",
  "/jobs",
  "/interview-results",
] as const;

type PageHeaderProps = {
  eyebrow: string;
  title: ReactNode;
  description: ReactNode;
  rightContent?: ReactNode;
  containerClassName?: string;
};

export default function PageHeader({
  title,
  description,
  rightContent,
  containerClassName = "",
}: PageHeaderProps) {
  const pathname = usePathname();
  if (!PAGE_HEADER_ROUTES.some((route) => route === pathname)) return null;

  return (
    <header className={`shared-page-header ${containerClassName}`}>
      <div className="shared-page-header__copy">
        <h1 className="page-title">{title}</h1>
        <p className="page-title-description">{description}</p>
      </div>
      {rightContent && <div className="shared-page-header__right">{rightContent}</div>}
    </header>
  );
}
