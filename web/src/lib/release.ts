"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { RELEASES_URL } from "@/lib/buddies";

export type OS = "mac" | "win" | "other";

export interface Release {
  version: string;
  macArm?: string;
  macIntel?: string;
  win?: string;
}

const noop = () => () => {};

export function useOS(): OS {
  return useSyncExternalStore(
    noop,
    () => {
      const ua = navigator.userAgent;
      if (/iPhone|iPad|Android/i.test(ua)) return "other";
      if (/Mac/i.test(navigator.platform || ua)) return "mac";
      if (/Win/i.test(navigator.platform || ua)) return "win";
      return "other";
    },
    () => "other",
  );
}

/** The newest GitHub release's installers, or null until (or unless) one is published. */
export function useRelease(): Release | null {
  const [release, setRelease] = useState<Release | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(RELEASES_URL.replace("github.com/", "api.github.com/repos/").replace("/releases/latest", "/releases/latest"), { signal: controller.signal, headers: { Accept: "application/vnd.github+json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tag_name?: string; assets?: { name: string; browser_download_url: string }[] } | null) => {
        if (!data?.assets) return;
        const find = (test: (n: string) => boolean) => data.assets?.find((a) => test(a.name))?.browser_download_url;
        setRelease({
          version: data.tag_name ?? "",
          macArm: find((n) => n.endsWith("-arm64.dmg")),
          macIntel: find((n) => n.endsWith("-x64.dmg")),
          win: find((n) => n.endsWith(".exe")),
        });
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return release;
}
