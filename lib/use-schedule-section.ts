"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchScheduleSections,
  RESERVATION_SECTION,
  type ScheduleSection,
} from "@/lib/schedule-sections-api";

/*
 * G411 当前看哪一组（样稿 https://claude.ai/artifact/C7geTZhFNN3WRnE7rW4xaX「已定」第 2 行，Annie 2026-12-04 Q1 A + 动手）：
 * 网址 ?section= → 这台电脑上次看的（localStorage）→ 本人在哪组排班 → Reservation Team。
 * 换组时写回网址（replaceState，不加历史）和 localStorage。只在页面上，不存后端。
 * 旧后端（GET /api/schedule/sections 404）⇒ sections = null、key = undefined：页面不出切换、接口不带 section，同今天。
 */

const STORE_KEY = "schedule.section";

function readUrl(): string | null {
  try {
    return new URL(window.location.href).searchParams.get("section");
  } catch {
    return null;
  }
}

function readStore(): string | null {
  try {
    return window.localStorage.getItem(STORE_KEY);
  } catch {
    return null;
  }
}

function writeChoice(key: string) {
  try {
    window.localStorage.setItem(STORE_KEY, key);
  } catch {
    // 存不了就只管这一次。
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("section") === key) return;
    url.searchParams.set("section", key);
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    // 改不了网址不影响页面。
  }
}

export interface ScheduleSectionState {
  /** 读完组列表（或确认是旧后端）才 true；之前页面别按组取数据。 */
  ready: boolean;
  /** 所有组（按 sort_order）；旧后端 / 还没读完 = null。 */
  sections: ScheduleSection[] | null;
  /** 当前组；旧后端 = null。 */
  current: ScheduleSection | null;
  /** 给接口的 section 参数；旧后端 = undefined（不带）。 */
  key: string | undefined;
  /** 切到另一组（调用方先处理没存的改动）。 */
  setSection: (key: string) => void;
  /** 改名以后重读组列表（Settings 弹窗的 onRenamed 里调）。 */
  reload: () => Promise<void>;
  /** 看的人自己在哪一组（后端 my_section；不是排班员工 / 旧回包 = null）。 */
  mine: string | null;
  /** 组 key → 名字；找不到回 key。 */
  labelOf: (key: string | undefined) => string;
}

/**
 * @param ownSection 本人所属组（排班名单里有这个人时给；没有 / 还不知道 = undefined）。
 *   只在网址和这台电脑都没有选择时用，而且只在第一次定组时用。
 */
export function useScheduleSection(ownSection?: string): ScheduleSectionState {
  const [sections, setSections] = useState<ScheduleSection[] | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const ownRef = useRef(ownSection);
  useEffect(() => {
    ownRef.current = ownSection;
  });

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const info = await fetchScheduleSections(signal);
      if (signal?.aborted) return;
      setSections(info?.sections ?? null);
      setMine(info?.mine ?? null);
    } catch {
      if (signal?.aborted) return;
      // 读不到组列表：当旧后端处理（不分组），不挡排班页。
      setSections(null);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  // 第一次定组：网址 → 这台电脑 → 本人所在组 → Reservation。
  const byDefault = useRef(false);
  useEffect(() => {
    if (!sections?.length || chosen) return;
    const valid = (k: string | null | undefined) => !!k && sections.some((s) => s.key === k);
    const url = readUrl();
    const stored = readStore();
    const fallback = valid(RESERVATION_SECTION) ? RESERVATION_SECTION : sections[0].key;
    const pick = valid(url) ? url! : valid(stored) ? stored! : valid(ownRef.current) ? ownRef.current! : valid(mine) ? mine! : fallback;
    byDefault.current = !valid(url) && !valid(stored);
    setChosen(pick);
  }, [sections, chosen, mine]);

  // 本人所在组往往要等 section=all 那次读回来才知道：还是默认选的、本人不在这组 ⇒ 切过去一次（不记进这台电脑）。
  useEffect(() => {
    if (!byDefault.current || !ownSection || ownSection === chosen) return;
    if (!sections?.some((s) => s.key === ownSection)) return;
    byDefault.current = false;
    setChosen(ownSection);
  }, [ownSection, chosen, sections]);

  const setSection = useCallback(
    (key: string) => {
      if (!sections?.some((s) => s.key === key)) return;
      byDefault.current = false;
      writeChoice(key);
      setChosen(key);
    },
    [sections],
  );

  const current = useMemo(
    () => (sections && chosen ? (sections.find((s) => s.key === chosen) ?? null) : null),
    [sections, chosen],
  );

  const labelOf = useCallback(
    (key: string | undefined) => sections?.find((s) => s.key === (key ?? RESERVATION_SECTION))?.label ?? key ?? "",
    [sections],
  );

  const reload = useCallback(() => load(), [load]);

  return {
    // 有组列表时要等定好组才算好。
    ready: ready && (!sections?.length || !!current),
    sections,
    current,
    key: current?.key,
    setSection,
    reload,
    labelOf,
    mine,
  };
}
