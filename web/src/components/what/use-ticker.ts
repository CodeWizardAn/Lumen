"use client";

import { useEffect, useState } from "react";

export function useTicker(ms: number, run: boolean, still: number) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!run) return;
    const id = window.setInterval(() => setTick((t) => t + 1), ms);
    return () => window.clearInterval(id);
  }, [ms, run]);
  return run ? tick : still;
}
