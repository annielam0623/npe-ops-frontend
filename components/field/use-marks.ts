import { useState } from "react";

import { fieldError } from "@/lib/field-api";

const SAVE_FAILED = "Could not save. Check your signal and try again.";

/**
 * 司机页一段名单上的标记（Boarded / Picked up / No show）：点一下马上存，再点一次同一个 = 取消。
 * `readAt` = 这份名单什么时候开始读的（performance.now）：之后才标的以手机上的为准，之前标的以名单为准。
 */
export function useMarks<S extends string>(readAt: number) {
  const [marks, setMarks] = useState<
    Record<number, { state: S | null; at: number }>
  >({});
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const stateOf = (id: number, listed: S | null | undefined): S | null =>
    marks[id]?.at > readAt ? marks[id].state : (listed ?? null);

  /** 存好 = true；没存上写红字、键不变。 */
  async function save(
    id: number,
    want: S | null,
    go: () => Promise<unknown>,
  ): Promise<boolean> {
    setError(null);
    setSaving((prev) => new Set(prev).add(id));
    try {
      await go();
      put([id], want);
      return true;
    } catch (e) {
      setError(fieldError(e, SAVE_FAILED));
      return false;
    } finally {
      setSaving((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  function put(ids: number[], state: S | null) {
    const at = performance.now();
    setMarks((prev) => ({
      ...prev,
      ...Object.fromEntries(ids.map((id) => [id, { state, at }])),
    }));
  }

  return {
    stateOf,
    save,
    put,
    error,
    clearError: () => setError(null),
    fail: (e: unknown) => setError(fieldError(e, SAVE_FAILED)),
    isSaving: (id: number) => saving.has(id),
  };
}
