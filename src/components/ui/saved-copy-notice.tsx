"use client";

import { useEffect } from "react";
import { useToast } from "@/lib/toast-context";

/**
 * Says so when the service worker answered this page load with a copy saved on
 * the device, because rates and rules on it may have changed since. The worker
 * marks such a response with a `saved-copy` Server-Timing entry (public/sw.js).
 */
export function SavedCopyNotice() {
  const { showToast } = useToast();

  useEffect(() => {
    const [load] = performance.getEntriesByType?.("navigation") ?? [];
    const marks = (load as PerformanceNavigationTiming | undefined)?.serverTiming ?? [];
    const mark = marks.find((entry) => entry.name === "saved-copy");
    if (!mark) return;
    const savedAt = new Date(mark.description);
    const from = Number.isNaN(savedAt.getTime())
      ? ""
      : ` from ${savedAt.toLocaleDateString("en", { dateStyle: "medium" })}`;
    showToast(`The connection is not responding. This is a saved copy${from}.`, "info");
  }, [showToast]);

  return null;
}
