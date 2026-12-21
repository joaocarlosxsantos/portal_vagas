"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export function PulseTracker(): null {
  const pathname = usePathname();
  const lastSentPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || lastSentPathRef.current === pathname) {
      return;
    }

    lastSentPathRef.current = pathname;

    void fetch("/api/pulse/hit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path: pathname }),
      keepalive: true,
    }).catch(() => {});
  }, [pathname]);

  return null;
}
