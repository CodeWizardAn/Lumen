"use client";

import { MotionConfig } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { BUDDIES, type Buddy, type BuddyId } from "@/lib/buddies";

interface BuddyContextValue {
  buddy: Buddy;
  next: () => void;
  select: (id: BuddyId) => void;
}

const BuddyContext = createContext<BuddyContextValue | null>(null);
const STORAGE_KEY = "wiser:buddy";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function readIndex() {
  try {
    return Math.max(0, BUDDIES.findIndex((b) => b.id === localStorage.getItem(STORAGE_KEY)));
  } catch {
    return 0;
  }
}

function writeIndex(index: number) {
  try {
    localStorage.setItem(STORAGE_KEY, BUDDIES[index].id);
  } catch {}
  listeners.forEach((listener) => listener());
}

export function BuddyProvider({ children }: { children: React.ReactNode }) {
  const index = useSyncExternalStore(subscribe, readIndex, () => 0);
  const buddy = BUDDIES[index];

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--buddy", buddy.color);
    root.style.setProperty("--buddy-wash", buddy.wash);
  }, [buddy]);

  const next = useCallback(() => writeIndex((readIndex() + 1) % BUDDIES.length), []);
  const select = useCallback((id: BuddyId) => writeIndex(Math.max(0, BUDDIES.findIndex((b) => b.id === id))), []);
  const value = useMemo(() => ({ buddy, next, select }), [buddy, next, select]);

  return (
    <BuddyContext.Provider value={value}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </BuddyContext.Provider>
  );
}

export function useBuddy() {
  const ctx = useContext(BuddyContext);
  if (!ctx) throw new Error("useBuddy must be used inside BuddyProvider");
  return ctx;
}
