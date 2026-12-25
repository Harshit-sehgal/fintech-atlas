"use client";

import type { ReactNode } from "react";

/**
 * Headless single-level disclosure (T156): a summary button that toggles a
 * content region, with correct `aria-expanded`. Extracted from the directory
 * atlas so every large, groupable list (regions, countries, categories, saved
 * searches) can collapse the same way instead of re-implementing the pattern.
 *
 * Controlled on purpose: the parent owns which groups are open, so it can open
 * the groups that hold the best matches while a search is active.
 *
 * `preview` is what a closed group still shows (the first few rows of a long
 * list, say); leave it out for a group that hides everything when closed.
 */
export function Disclosure({
  open,
  onToggle,
  summary,
  children,
  preview,
  className = "",
  summaryClassName = "",
}: {
  open: boolean;
  onToggle: () => void;
  summary: (expanded: boolean) => ReactNode;
  children: ReactNode;
  preview?: ReactNode;
  className?: string;
  summaryClassName?: string;
}) {
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} onClick={onToggle} className={summaryClassName}>
        {summary(open)}
      </button>
      {open ? <div>{children}</div> : preview ? <div>{preview}</div> : null}
    </div>
  );
}
