import { useEffect, useState } from "react";

const CACHE_KEY = "ospw-downloads-v1";
const CACHE_TTL = 60 * 60 * 1000;

function formatDownloads(n: number): string {
  return n.toLocaleString("en-US");
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useNpmDownloads() {
  const [month, setMonth] = useState<number | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    let shown = false;

    const show = (value: number, animate: boolean) => {
      if (cancelled) return;
      setUnavailable(false);
      if (!animate || prefersReducedMotion()) {
        setMonth(value);
        return;
      }
      const start = performance.now();
      const duration = 600;
      const tick = (now: number) => {
        if (cancelled) return;
        const p = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        setMonth(Math.round(value * eased));
        if (p < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };

    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null") as {
        month?: number;
        at?: number;
      } | null;
      if (cached && typeof cached.month === "number" && typeof cached.at === "number" && Date.now() - cached.at < CACHE_TTL) {
        show(cached.month, false);
        shown = true;
      }
    } catch {
      /* corrupt cache — a fresh fetch decides */
    }

    const load = async () => {
      try {
        const res = await fetch(
          "https://api.npmjs.org/downloads/point/last-month/openspec-playwright",
          { signal: AbortSignal.timeout(5000) },
        );
        if (!res.ok) {
          if (!shown) setUnavailable(true);
          return;
        }
        const value = (await res.json()).downloads;
        if (typeof value !== "number") {
          if (!shown) setUnavailable(true);
          return;
        }
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ month: value, at: Date.now() }));
        } catch {
          /* storage unavailable */
        }
        show(value, true);
      } catch {
        if (!shown) setUnavailable(true);
      }
    };
    void load();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, []);

  return {
    month,
    unavailable,
    label:
      month !== null
        ? `Downloads ${formatDownloads(month)} per month`
        : unavailable
          ? "npm downloads per month unavailable"
          : "npm downloads per month",
  };
}
