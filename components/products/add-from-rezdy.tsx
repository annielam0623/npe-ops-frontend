"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { TBODY_CLASS, TR_CLASS } from "@/components/pickup-locations/legacy-ui";
import { usePhoneInfo } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchRezdyCatalog } from "@/lib/products-api";
import { cn } from "@/lib/utils";
import type { ProductGroup, RezdyCatalogProduct } from "@/types";

import { groupLabel, selectableGroups, typeLabel } from "./config";
import {
  cellInClass,
  CODE_CELL_CLASS,
  PROD_BTN_ADD_CLASS,
  PROD_TD_CLASS,
  PROD_TH_CLASS,
  REZDY_NAME_CLASS,
} from "./legacy-ui";

/** 一行的选择和结果（同橙色卡 MissingCard 的 RowState）。 */
interface RowState {
  groupId: string;
  type: string;
  internal: string;
  status: "idle" | "adding" | "added";
  error: string | null;
}

const EMPTY_ROW: RowState = {
  groupId: "",
  type: "",
  internal: "",
  status: "idle",
  error: null,
};

/** 先露 20 个，「Show 20 more」再看（后端说现在约 206 个）。 */
const PAGE = 20;
const CELL_SELECT = cellInClass();
const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function createdLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `created ${DATE_FORMAT.format(d)}`;
}

/** 手机上表格每行变成上下排的小卡：每格前面写列名（data-l）。 */
const TD_PHONE =
  "max-sm:block max-sm:py-1 max-sm:before:mr-2 max-sm:before:inline-block max-sm:before:w-[6.5em] max-sm:before:text-[11px] max-sm:before:text-[#64748b] max-sm:before:content-[attr(data-l)]";

/**
 * Products 页「+ Add product」面板（preview https://claude.ai/artifact/4bP4ophWtB1Kk1g7k78MBb ，Annie 2026-12-09「Add product动手」）：
 * 提前加 Rezdy 上有、还没人订过的产品。
 * - 数据从哪来：后端 GET /api/settings/products/rezdy-catalog，面板打开取一次、搜索在页面上筛（d0：Rezdy 有、manifest_products 没有的码，Rezdy 新建的在前）；
 *   订单里出现过的码（橙色卡 /missing 那些）前端再去掉，同一个产品不在两处出现。
 * - 到哪去：点 Add 照橙色卡 POST /api/settings/products（product_name = Rezdy 名字）⇒ All Products、Manifests 按组归类、报表按 Category；
 *   第一张订单进来时 webhook 不新建行、不动组和分类，只更新 product_name。
 * - 每行点蓝色 Add 直接存（同橙色卡；Annie 2026-10-30「直接点了就可以不需要再次保存的可以保留蓝色」），下拉和 Internal name 点 Add 前只留在页面上。
 * - 加好的行原地变绿「Added ✓」不消失（同橙色卡，免得下面的行往上挪）；失败在名字下红字「Not added: …」。
 */
export function AddFromRezdy({
  groups,
  bookingTypes,
  missingCodes,
  onAdd,
  onUnauthorized,
}: {
  groups: ProductGroup[];
  bookingTypes: string[];
  /** 橙色卡里的码（订单里出现过、表里没有）：这里不出。 */
  missingCodes: ReadonlySet<string>;
  /** 加一个；失败抛出的 Error.message 就是给人看的原因。 */
  onAdd: (
    p: RezdyCatalogProduct,
    choice: { groupId: string; type: string; internal: string },
  ) => Promise<void>;
  onUnauthorized: () => void;
}) {
  const [q, setQ] = useState("");
  const [products, setProducts] = useState<RezdyCatalogProduct[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [reloadKey, setReloadKey] = useState(0);
  const info = usePhoneInfo("About adding a product from Rezdy", {
    onPaper: true,
  });
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  // 打开面板取一次（d0 审查 12-09：每次请求可能要调 Rezdy 约 7 秒）；只有 Retry 才重取，搜索在页面上筛。
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetchRezdyCatalog(controller.signal)
      .then((res) => {
        setProducts(res.products ?? []);
        setShown(PAGE);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        if (isStatus(err, 401)) onUnauthorizedRef.current();
        else setError(describeError(err));
      });
    return () => controller.abort();
  }, [reloadKey]);

  // 按码或名字包含、不分大小写。加好的那几行不重取，照样留在列表里（绿的）。
  const needle = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      (products ?? []).filter(
        (p) =>
          (!missingCodes.has(p.product_code) ||
            rows[p.product_code]?.status === "added") &&
          (!needle ||
            p.product_code.toLowerCase().includes(needle) ||
            (p.name ?? "").toLowerCase().includes(needle)),
      ),
    [products, missingCodes, rows, needle],
  );
  const visible = list.slice(0, shown);
  const searching = needle !== "";

  function rowOf(code: string): RowState {
    return rows[code] ?? EMPTY_ROW;
  }
  function patch(code: string, next: Partial<RowState>) {
    setRows((prev) => ({
      ...prev,
      [code]: { ...(prev[code] ?? EMPTY_ROW), ...next },
    }));
  }

  async function add(p: RezdyCatalogProduct) {
    const row = rowOf(p.product_code);
    if (row.status !== "idle") return;
    patch(p.product_code, { status: "adding", error: null });
    try {
      await onAdd(p, {
        groupId: row.groupId,
        type: row.type,
        internal: row.internal.trim(),
      });
      patch(p.product_code, { status: "added" });
    } catch (err) {
      patch(p.product_code, {
        status: "idle",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <div
      data-add-from-rezdy
      className="border-b-[0.5px] border-black/[.08] bg-[#fbfaf6] night:border-white/10 night:bg-white/[.02]"
    >
      <div className="px-4 pt-3 pb-1 text-[12px] leading-[1.6] text-[#334155] night:text-white/70">
        <b className="text-[#1a1a1a] night:text-white/90">
          Add a product from Rezdy
        </b>
        {info.button}
        <span className={info.hide}>
          {" "}
          — products that are on Rezdy but not in this list yet, newest on Rezdy
          first. Add one before its first order comes in. Products that already
          have orders are in the orange &ldquo;Not in this list yet&rdquo; card
          instead. The name comes from Rezdy and keeps updating on its own;
          Rezdy type is for reference only. Products with &ldquo;test&rdquo; or
          &ldquo;draft&rdquo; in the name are not listed.
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-2 pb-2.5">
        <input
          type="text"
          inputMode="search"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setShown(PAGE);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && q) {
              setQ("");
              setShown(PAGE);
            }
          }}
          placeholder="Rezdy product code or name"
          aria-label="Search Rezdy products"
          className="w-[340px] max-w-full rounded-[7px] border-[0.5px] border-black/25 bg-white px-2.5 py-1.5 text-[13px] text-[#1a1a1a] focus:border-[#1a1a1a] focus:outline-none max-sm:w-full night:border-white/15 night:bg-white/[.04] night:text-white/90"
        />
        {!loading && !error && list.length ? (
          <span
            data-rezdy-count
            className="text-[12px] text-[#475569] night:text-white/50"
          >
            {list.length} on Rezdy, not in this list
            {searching ? " (matching)" : ""}
          </span>
        ) : null}
      </div>

      {loading ? (
        <p
          role="status"
          data-rezdy-loading
          className="px-4 pb-3.5 text-[12px] text-[#475569] night:text-white/50"
        >
          Loading Rezdy products… This can take a few seconds the first time.
        </p>
      ) : error ? (
        <div
          role="alert"
          data-rezdy-error
          className="mx-4 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border border-[#f5c2c2] bg-[#fdeaea] px-3 py-2 text-[12px] text-[#A32D2D] night:border-red-400/30 night:bg-red-500/10 night:text-red-300"
        >
          <span>Could not load Rezdy products: {error}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="cursor-pointer font-semibold underline underline-offset-2"
          >
            Retry
          </button>
        </div>
      ) : list.length === 0 ? (
        <p
          data-rezdy-empty
          className="px-4 pb-3.5 text-[12px] text-[#475569] night:text-white/50"
        >
          {searching
            ? `No Rezdy product matches “${q.trim()}” that is not already in this list. Check the code, or look in All Products and the orange card.`
            : "Every Rezdy product is already in this list."}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]">
              <thead className="max-sm:hidden">
                <tr>
                  <th className={PROD_TH_CLASS}>Code</th>
                  <th className={PROD_TH_CLASS}>Rezdy name</th>
                  <th className={PROD_TH_CLASS}>Group</th>
                  <th className={PROD_TH_CLASS}>Category</th>
                  <th className={PROD_TH_CLASS}>Internal name</th>
                  <th className={PROD_TH_CLASS}>
                    <span className="sr-only">Add</span>
                  </th>
                </tr>
              </thead>
              <tbody className={TBODY_CLASS}>
                {visible.map((p) => {
                  const row = rowOf(p.product_code);
                  const added = row.status === "added";
                  const adding = row.status === "adding";
                  const meta = [
                    p.product_type ? `Rezdy type ${p.product_type}` : "",
                    createdLabel(p.date_created),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr
                      key={p.product_code}
                      data-rezdy-row={p.product_code}
                      data-added={added || undefined}
                      className={cn(
                        TR_CLASS,
                        "max-sm:block max-sm:border-b-[0.5px] max-sm:border-black/[.08] max-sm:py-2",
                        added &&
                          "bg-[#f4fdf6] text-[#166534] night:bg-emerald-400/10 night:text-emerald-300",
                      )}
                    >
                      <td
                        data-l="Code"
                        className={cn(PROD_TD_CLASS, CODE_CELL_CLASS, TD_PHONE)}
                      >
                        {p.product_code}
                      </td>
                      <td
                        data-l="Rezdy name"
                        className={cn(
                          PROD_TD_CLASS,
                          REZDY_NAME_CLASS,
                          "[overflow-wrap:anywhere]",
                          TD_PHONE,
                        )}
                      >
                        {p.name || (
                          <i className="text-[#1a1a1a] night:text-white/35">
                            (no name)
                          </i>
                        )}
                        {meta ? (
                          <span className="block text-[11px] text-[#64748b] night:text-white/35">
                            {meta}
                          </span>
                        ) : null}
                        {row.error ? (
                          <p
                            role="alert"
                            className="mt-[3px] text-[11px] text-[#A32D2D] night:text-red-300"
                          >
                            Not added: {row.error}
                          </p>
                        ) : null}
                      </td>
                      <td
                        data-l="Group"
                        className={cn(PROD_TD_CLASS, TD_PHONE)}
                      >
                        {added ? (
                          groupLabelOf(groups, row.groupId) || "No group"
                        ) : (
                          <SelectMenu
                            aria-label={`Group for ${p.product_code}`}
                            value={row.groupId}
                            options={[
                              { value: "", label: "— no group —" },
                              ...selectableGroups(groups, null).map((g) => ({
                                value: String(g.id),
                                label: String(groupLabel(g)),
                              })),
                            ]}
                            disabled={adding}
                            onChange={(next) =>
                              patch(p.product_code, { groupId: next })
                            }
                            className={CELL_SELECT}
                          />
                        )}
                      </td>
                      <td
                        data-l="Category"
                        className={cn(PROD_TD_CLASS, TD_PHONE)}
                      >
                        {added ? (
                          typeLabel(row.type) || "Blank"
                        ) : (
                          <SelectMenu
                            aria-label={`Category for ${p.product_code}`}
                            value={row.type}
                            options={[
                              { value: "", label: "— blank (falls back) —" },
                              ...bookingTypes.map((t) => ({
                                value: String(t),
                                label: String(typeLabel(t)),
                              })),
                            ]}
                            disabled={adding}
                            onChange={(next) =>
                              patch(p.product_code, { type: next })
                            }
                            className={CELL_SELECT}
                          />
                        )}
                      </td>
                      <td
                        data-l="Internal name"
                        className={cn(PROD_TD_CLASS, TD_PHONE)}
                      >
                        {added ? (
                          row.internal.trim() || "—"
                        ) : (
                          <input
                            type="text"
                            aria-label={`Internal name for ${p.product_code}`}
                            value={row.internal}
                            maxLength={100}
                            placeholder="optional"
                            disabled={adding}
                            onChange={(e) =>
                              patch(p.product_code, {
                                internal: e.target.value,
                              })
                            }
                            className={CELL_SELECT}
                          />
                        )}
                      </td>
                      <td
                        className={cn(
                          PROD_TD_CLASS,
                          "whitespace-nowrap max-sm:block max-sm:py-1",
                        )}
                      >
                        {added ? (
                          <span className="font-semibold whitespace-nowrap">
                            Added ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void add(p)}
                            disabled={adding}
                            className={PROD_BTN_ADD_CLASS}
                          >
                            {adding ? "Adding…" : "Add"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.length > visible.length ? (
            <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[12px] text-[#475569] night:text-white/50">
              <button
                type="button"
                data-rezdy-more
                onClick={() => setShown((n) => n + PAGE)}
                className="cursor-pointer rounded-[7px] border-[0.5px] border-black/25 bg-white px-3 py-1 font-semibold text-[#1a1a1a] night:border-white/15 night:bg-white/[.04] night:text-white/90"
              >
                Show {Math.min(PAGE, list.length - visible.length)} more
              </button>
              <span>
                {visible.length} of {list.length} shown
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function groupLabelOf(groups: ProductGroup[], id: string): string {
  const g = groups.find((x) => String(x.id) === id);
  return g ? groupLabel(g) : "";
}
