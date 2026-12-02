"use client";

import { createContext, useContext } from "react";

/**
 * 后端有没有 Keep（GET /api/dispatch/ccl-keep 回 405 = 有，见 lib/dispatch-api.ts cclKeepSupported）。
 * 没有（旧后端 404、还没探到）⇒ 红条上不出 Keep 键，How to use 也不写。
 */
export const CclKeepContext = createContext(false);

export function useCclKeep(): boolean {
  return useContext(CclKeepContext);
}
