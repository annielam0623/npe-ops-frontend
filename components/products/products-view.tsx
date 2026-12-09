"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { byTick } from "@/lib/by-tick";
import { usePermissions } from "@/lib/staff-permissions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  CARD_CLASS,
  CARD_HEADER_CLASS,
  CARD_TITLE_CLASS,
  HEADER_SEARCH_CLASS,
  LegacyHowTo,
  LegacyPageHeader,
} from "@/components/pickup-locations/legacy-ui";
import { ErrorBanner, Panel } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  bulkUpdateProducts,
  createProduct,
  fetchMissingProducts,
  fetchProductGroups,
  fetchProducts,
  setProductActive,
  setProductTourType,
  updateProduct,
} from "@/lib/products-api";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { cn } from "@/lib/utils";
import type {
  ManifestSetup,
  MissingProduct,
  Product,
  ProductBulkInput,
  RezdyCatalogProduct,
  ProductGroups,
  ProductUpdateInput,
} from "@/types";

import {
  groupLabel,
  selectableGroups,
  groupSections,
  matchesSearch,
  needsCategory,
  registerCategoryNames,
  typeLabel,
} from "./config";
import { AddFromRezdy } from "./add-from-rezdy";
import { AttentionBanner } from "./attention-banner";
import { BulkBar } from "./bulk-bar";
import { CategoriesCard } from "./categories-card";
import { BULK_SELECT_CLASS } from "./legacy-ui";
import { GroupsCard } from "./groups-card";
import { ManifestSetupPanel } from "./manifest-setup-panel";
import { sectionTourTypeLabel } from "./section-tour-type";
import { MissingCard } from "./missing-card";
import { ProductLog } from "./product-log";
import { ProductsTable, type RowDraft } from "./products-table";
import { savedAt, type SaveState, UnsavedProvider } from "./unsaved";
import { SelectMenu } from "@/components/ui/select-menu";

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; products: Product[]; meta: ProductGroups };

const KEEP = "__keep__";

/** 整页包一层：没存的块离开页面时一起问、Bus Manifest setup 10 分钟没活动自动存（./unsaved）。 */
export function ProductsView() {
  return (
    <UnsavedProvider>
      <ProductsPage />
    </UnsavedProvider>
  );
}

function ProductsPage() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [adminPanels, setAdminPanels] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  /** 「还没加进列表」只在打开页面时拉一次（加完不重画，同旧页面）；拉不到不影响列表。 */
  const [missing, setMissing] = useState<MissingProduct[] | null>(null);
  const [search, setSearch] = useState("");
  /** 「+ Add product」面板（Annie 2026-12-09「Add product动手」）：默认收着，点键打开。 */
  const [addOpen, setAddOpen] = useState(false);
  const [needsOnly, setNeedsOnly] = useState(false);
  /** 展开着的组（默认只有 No group 展开，Annie 2026-11-21 Q1=A）。 */
  const [opened, setOpened] = useState<Set<string>>(() => new Set(["none"]));
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [bulkGroup, setBulkGroup] = useState(KEEP);
  const [bulkType, setBulkType] = useState(KEEP);
  const [bulkTourPick, setBulkTour] = useState(KEEP);
  /** Bus Manifest setup 读到的设置：非门票产品的 Tour type 按节显示（后端 G130）。 */
  const [setupData, setSetupData] = useState<ManifestSetup | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  /** 刚存好的产品行（换组后行挪到新组下面会重建，接着显示 Saved）。 */
  const [rowSaved, setRowSaved] = useState<Record<number, SaveState>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [message, setMessage] = useState<{
    tone: "error" | "info";
    text: string;
  } | null>(null);
  const [logVersion, setLogVersion] = useState(0);
  /** 商品改了组以后 Manifest setup 面板要重拉（旧页面不会，面板会过时）。 */
  const [setupVersion, setSetupVersion] = useState(0);
  const redirectingRef = useRef(false);
  // 顶部提醒区点了某一项跳过来（Annie 2026-10-23）：对应的行亮起来并滚过去。
  const [highlightProductId, setHighlightProductId] = useState<number | null>(
    null,
  );
  const [highlightMissingCode, setHighlightMissingCode] = useState<
    string | null
  >(null);
  const [forecastJump, setForecastJump] = useState<{
    manifestId: number;
    itemKey: string;
  } | null>(null);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);
  // Categories 卡有开关（product_categories，默认只 admin / Super Admin，Annie 2026-10-25）。
  const pageVisibility = usePageVisibility(redirectToLogin);

  const applyLoadError = useCallback(
    (error: unknown) => {
      if (isStatus(error, 401)) redirectToLogin();
      else if (isStatus(error, 403)) setView({ kind: "forbidden" });
      else setView({ kind: "error", message: describeError(error) });
    },
    [redirectToLogin],
  );

  // 全部按照勾选（Annie 2026-10-30 置顶 10c）：开关开着按勾（settings.products，同后端接口），关着照旧；Super Admin 全过。
  const tickPerms = usePermissions();
  const tickPermsRef = useRef(tickPerms);
  tickPermsRef.current = tickPerms;
  useEffect(() => {
    // 权限读完再判断（开关开着时要按勾）。
    if (!tickPerms.ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    setView({ kind: "loading" });
    (async () => {
      try {
        const me = await fetchCurrentUser(signal);
        if (signal.aborted) return;
        if (
          !byTick(tickPermsRef.current, "settings.products", {
            superAdmin: !!me.is_superadmin,
          })
        ) {
          setView({ kind: "forbidden" });
          return;
        }
        const [products, meta] = await Promise.all([
          fetchProducts(signal),
          fetchProductGroups(signal),
        ]);
        if (signal.aborted) return;
        // Bus Manifest setup 后端 /api/settings/manifest-setup/* 仍是 require_admin（按角色，64 2026-11-01）：只有 admin 才出那一块；
        // 里面的 7 Days Forecast 几项另按 settings.forecast 的勾（manifest-setup-panel.tsx）。
        setAdminPanels(!!me.is_admin || !!me.is_superadmin);
        setView({ kind: "ready", products, meta });
        fetchMissingProducts(signal)
          .then((list) => !signal.aborted && setMissing(list))
          .catch(() => !signal.aborted && setMissing([]));
      } catch (error) {
        if (!signal.aborted) applyLoadError(error);
      }
    })();
    return () => controller.abort();
  }, [reloadKey, applyLoadError, tickPerms.ready, tickPerms.active]);

  /** Groups 一块改了组以后：组清单、产品（组标题 / 顺序）、「Not in this list yet」都重拉（同旧页面 reloadGroupsAndProducts）。 */
  const reloadGroups = useCallback(async () => {
    setLogVersion((v) => v + 1);
    try {
      const [products, meta] = await Promise.all([
        fetchProducts(),
        fetchProductGroups(),
      ]);
      setView((prev) =>
        prev.kind === "ready" ? { ...prev, products, meta } : prev,
      );
      setMissing(await fetchMissingProducts().catch(() => []));
    } catch (error) {
      applyLoadError(error);
    }
  }, [applyLoadError]);

  /** Categories 卡新建 / 停用以后重拉分类清单（各处下拉跟着变）。 */
  const reloadCategories = useCallback(async () => {
    setLogVersion((v) => v + 1);
    try {
      const meta = await fetchProductGroups();
      setView((prev) => (prev.kind === "ready" ? { ...prev, meta } : prev));
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
    }
  }, [redirectToLogin]);

  const refresh = useCallback(async () => {
    setLogVersion((v) => v + 1);
    try {
      const products = await fetchProducts();
      setView((prev) => (prev.kind === "ready" ? { ...prev, products } : prev));
    } catch (error) {
      applyLoadError(error);
    }
  }, [applyLoadError]);

  function patchProduct(id: number, patch: Partial<Product>) {
    setView((prev) =>
      prev.kind === "ready"
        ? {
            ...prev,
            products: prev.products.map((p) =>
              p.id === id ? { ...p, ...patch } : p,
            ),
          }
        : prev,
    );
  }

  /**
   * 一行的 Save（Annie 2026-10-29：下拉、输入都先放在页面上，按 Save 才存）：
   * Internal name / Group / Category 有改的就一次 PUT（整体覆盖，三项都带这一行现在的值）；
   * 门票产品的 Tour type 改了再单独 PATCH（PUT 不带它，互不覆盖）。存不上返回后端原话，这一行的改动留着、红字写在行里。
   */
  async function saveRow(p: Product, d: RowDraft): Promise<string | null> {
    const sent: ProductUpdateInput = {
      internal_name: d.internal_name,
      manifest_id: d.manifest_id,
      booking_type: d.booking_type,
    };
    const putNeeded =
      sent.internal_name !== p.internal_name ||
      sent.manifest_id !== p.manifest_id ||
      sent.booking_type !== (p.booking_type ?? "");
    const tourNeeded =
      d.booking_type === "ticket" &&
      d.ticket_tour_type !== (p.ticket_tour_type ?? null);
    setMessage(null);
    try {
      if (putNeeded) {
        await updateProduct(p.id, sent);
        patchProduct(p.id, {
          internal_name: sent.internal_name,
          manifest_id: sent.manifest_id,
          booking_type: sent.booking_type || null,
        });
      }
      if (tourNeeded) {
        try {
          const r = await setProductTourType(p.id, d.ticket_tour_type);
          patchProduct(p.id, { ticket_tour_type: r.ticket_tour_type });
        } catch (error) {
          if (isStatus(error, 401)) throw error;
          return `Could not save the tour type: ${describeError(error)}`;
        }
      }
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return "";
      }
      return `Could not save: ${describeError(error)}`;
    } finally {
      setLogVersion((v) => v + 1);
    }
    setRowSaved((m) => ({
      ...m,
      [p.id]: { kind: "saved", at: savedAt(), auto: false },
    }));
    if (putNeeded && sent.manifest_id !== p.manifest_id) {
      // 换了组：重拉，让这一行挪到新组下面；Manifest setup 面板也跟着更新。
      setSetupVersion((v) => v + 1);
      void refresh();
    }
    return null;
  }

  async function toggleActive(p: Product) {
    setBusyId(p.id);
    setMessage(null);
    try {
      await setProductActive(p.id, !p.is_active);
      patchProduct(p.id, { is_active: !p.is_active });
      setLogVersion((v) => v + 1);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setMessage({
        tone: "error",
        text: `Could not change the status of ${p.product_code}: ${describeError(error)}`,
      });
    } finally {
      setBusyId(null);
    }
  }

  /** 勾选的产品是哪一种：全是门票 / 全不是门票 / 两种都有。 */
  function pickedKind(): "ticket" | "bus" | "mixed" {
    const list =
      view.kind === "ready"
        ? view.products.filter((p) => picked.has(p.id))
        : [];
    const tickets = list.filter((p) => p.booking_type === "ticket").length;
    if (tickets && tickets < list.length) return "mixed";
    return tickets ? "ticket" : "bus";
  }
  // 非门票产品的 tour type 改成按节设了（旧列没人读）：选中的全是非门票 ⇒ 批量条的 Tour type 灰掉，也不带旧值。
  const bulkTour = pickedKind() === "bus" ? KEEP : bulkTourPick;

  async function applyBulk() {
    const input: ProductBulkInput = { ids: [...picked] };
    if (bulkGroup !== KEEP)
      input.manifest_id = bulkGroup ? Number(bulkGroup) : null;
    if (bulkType !== KEEP) input.booking_type = bulkType;
    if (bulkTour !== KEEP) {
      // 选中的全是门票 ⇒ 门票的 tour type；全不是门票 ⇒ 巴士团的（混着的在工具条上就拦下了）。
      if (pickedKind() === "ticket") input.ticket_tour_type = bulkTour || null;
      else input.bus_tour_type = bulkTour || null;
    }
    try {
      const result = await bulkUpdateProducts(input);
      setPicked(new Set());
      if (result.unchanged || result.missing) {
        setMessage({
          tone: "info",
          text: `${result.updated} updated · ${result.unchanged} already set that way · ${result.missing} no longer in the list`,
        });
      }
      if (bulkGroup !== KEEP) setSetupVersion((v) => v + 1);
      setBulkConfirm(false);
      void refresh();
      return { status: "ok" } as const;
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return { status: "redirecting" } as const;
      }
      return { status: "error", message: describeError(error) } as const;
    }
  }

  async function addMissing(
    m: MissingProduct,
    choice: { groupId: string; type: string; internal: string },
  ) {
    try {
      await createProduct({
        product_code: m.product_code,
        product_name: m.product_name,
        internal_name: choice.internal,
        manifest_id: choice.groupId ? Number(choice.groupId) : null,
        booking_type: choice.type,
      });
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      }
      throw new Error(describeError(error));
    }
    if (choice.groupId) setSetupVersion((v) => v + 1);
    void refresh();
  }

  /** 「+ Add product」：Rezdy 上有、还没人订过的产品，照橙色卡同一个 POST 建档（product_name = Rezdy 名字）。 */
  async function addFromRezdy(
    p: RezdyCatalogProduct,
    choice: { groupId: string; type: string; internal: string },
  ) {
    try {
      await createProduct({
        product_code: p.product_code,
        product_name: p.name,
        internal_name: choice.internal,
        manifest_id: choice.groupId ? Number(choice.groupId) : null,
        booking_type: choice.type,
      });
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      }
      throw new Error(describeError(error));
    }
    if (choice.groupId) setSetupVersion((v) => v + 1);
    void refresh();
  }

  /** 顶部提醒区「Leave as is」：整体覆盖式 PUT，三项照现在的值原样带上，只多带一个 attention_dismissed。 */
  async function dismissProductAttention(p: Product) {
    const sent: ProductUpdateInput = {
      internal_name: p.internal_name,
      manifest_id: p.manifest_id,
      booking_type: p.booking_type ?? "",
      attention_dismissed: true,
    };
    try {
      await updateProduct(p.id, sent);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      }
      throw new Error(describeError(error));
    }
    patchProduct(p.id, { attention_dismissed: true });
  }

  /** 顶部提醒区「Leave as is」认领孤儿代码：不选组/分类地建档，顺带 attention_dismissed。 */
  async function claimMissingAttention(m: MissingProduct) {
    try {
      await createProduct({
        product_code: m.product_code,
        product_name: m.product_name,
        internal_name: "",
        manifest_id: null,
        booking_type: "",
        attention_dismissed: true,
      });
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      }
      throw new Error(describeError(error));
    }
    void refresh();
  }

  /** 跳到某个产品的行：先清掉搜索 / 「Show only these」，不然这一行可能被过滤掉、根本不在 DOM 里。 */
  function jumpToProduct(id: number) {
    setSearch("");
    setNeedsOnly(false);
    setHighlightProductId(id);
    // 跳过去的那一组展开。
    const p = products.find((x) => x.id === id);
    if (p) {
      const key = p.manifest_id === null ? "none" : String(p.manifest_id);
      setOpened((o) => new Set(o).add(key));
    }
  }

  /**
   * G381：点 TripGuru 对照里的编码跳到那一行（Annie 2026-11-24 F2 选 A）。同一行再点一次也要再滚过去：
   * 先清掉高亮、下一拍再设（行的 useEffect 只在 highlighted 变了时滚）。
   */
  function jumpToCode(code: string) {
    const p = products.find((x) => x.product_code === code);
    if (!p) return;
    if (highlightProductId === p.id) {
      setHighlightProductId(null);
      window.setTimeout(() => jumpToProduct(p.id), 0);
      return;
    }
    jumpToProduct(p.id);
  }

  if (view.kind !== "ready") {
    return (
      <Shell>
        {view.kind === "forbidden" ? (
          <Panel>
            <p className="font-medium text-stone-800 night:text-white/90">
              Admin access required
            </p>
            <p className="mt-1">Only admins can change products.</p>
          </Panel>
        ) : view.kind === "error" ? (
          <ErrorBanner
            actionLabel="Retry"
            onAction={() => setReloadKey((k) => k + 1)}
          >
            Could not load the product list: {view.message}
          </ErrorBanner>
        ) : (
          <Panel>Loading…</Panel>
        )}
      </Shell>
    );
  }

  const { products, meta } = view;
  const groups = meta.groups;
  const inactive = products.filter((p) => !p.is_active).length;
  const needCount = products.filter(needsCategory).length;
  const showNeedsOnly = needsOnly && needCount > 0;
  const visibleList = products.filter(
    (p) => matchesSearch(p, search) && (!showNeedsOnly || needsCategory(p)),
  );
  const visibleIds = new Set(visibleList.map((p) => p.id));
  const sections = groupSections(products, visibleIds);
  // 大项折叠（Annie 2026-11-21）：默认都收起，No group 展开；搜索 / 只看没分类的时，有结果的组自动展开。不记住。
  const searching = !!search.trim() || showNeedsOnly;
  const folded = new Set(
    searching ? [] : sections.map((s) => s.key).filter((k) => !opened.has(k)),
  );
  const toggleFold = (key: string) =>
    setOpened((o) => {
      const next = new Set(o);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allVisiblePicked =
    visibleList.length > 0 && visibleList.every((p) => picked.has(p.id));
  const groupName = (id: string) =>
    id
      ? (groups.find((g) => String(g.id) === id)?.display_name ?? "")
      : "No group";
  /** null = 后端还不支持 tour type（manifests-fields 包落地前），整列和批量下拉都不显示。 */
  const tourTypes = meta.ticket_tour_types ?? null;
  /** 巴士团的 tour type 选项；null = 后端还没上 auto-send，不是门票的产品那一格照旧空着。 */
  const busTourTypes = meta.bus_tour_types ?? null;
  // 批量 tour type：选中的全是门票 ⇒ 门票的清单；全不是门票 ⇒ 巴士团的清单；混着 ⇒ 不能改。
  const kind = pickedKind();
  const bulkTourTypes =
    kind === "ticket" ? tourTypes : kind === "bus" ? busTourTypes : null;
  const tourLabel = (key: string) =>
    key
      ? (bulkTourTypes?.find((t) => t.key === key)?.label ?? key)
      : "no tour type";
  // 后端（契约 E 补充）：tour type 必须单独一次批量，同时带组 / 分类整批 400；
  // 门票和不是门票的两种 tour type 不能一次改（各自限定的分类相反）。这里先拦下，不发请求。
  const tourMixed =
    bulkTour !== KEEP && (bulkGroup !== KEEP || bulkType !== KEEP);
  const tourKindMixed = bulkTour !== KEEP && kind === "mixed";
  // 先选了值、再改勾选换了一种产品：值不在这一种的清单里，不让套用。
  const tourStale =
    bulkTour !== KEEP &&
    bulkTour !== "" &&
    !tourKindMixed &&
    !bulkTourTypes?.some((t) => t.key === bulkTour);
  const tourBlocked = tourMixed || tourKindMixed || tourStale;
  const nothingChosen =
    bulkGroup === KEEP && bulkType === KEEP && bulkTour === KEEP;

  // Category 下拉：后端随组清单下发的 booking_types（只含启用的；产品 / 组已经在用的停用分类，各自的下拉另会补上当前值）。
  // 显示名同时登记给 typeLabel。组清单里没有 categories（G141 之前的后端）时 Categories 卡不显示。
  const categories = meta.categories ?? null;
  registerCategoryNames(categories ?? []);
  const bookingTypes = meta.booking_types;
  /** 橙色卡里的码（订单里出现过）：「+ Add product」面板里不再列。 */
  const missingCodes = new Set((missing ?? []).map((m) => m.product_code));

  return (
    <Shell
      count={`${products.length} products${inactive ? ` · ${inactive} inactive` : ""}`}
    >
      <AttentionBanner
        products={products}
        groups={groups}
        missing={missing ?? []}
        onDismissProduct={dismissProductAttention}
        onClaimMissing={claimMissingAttention}
        onJumpToProduct={jumpToProduct}
        onJumpToMissing={setHighlightMissingCode}
        onJumpToForecast={(manifestId, itemKey) =>
          setForecastJump({ manifestId, itemKey })
        }
      />

      {/* How to use：电脑上照旧在这里；手机上放到页面最底（Annie 2026-11-01 手机版规则）。 */}
      <div className="max-sm:hidden">
        <HowToUse />
      </div>

      {/* 同旧页面：Groups 在 Manifest setup 上面，默认收起。 */}
      <GroupsCard
        groups={groups}
        products={products}
        bookingTypes={bookingTypes}
        onChanged={reloadGroups}
        onUnauthorized={redirectToLogin}
      />

      {categories && pageVisibility.visible("product_categories") ? (
        <CategoriesCard
          categories={categories}
          products={products}
          groups={groups}
          onChanged={reloadCategories}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {adminPanels ? (
        <ManifestSetupPanel
          version={setupVersion}
          onUnauthorized={redirectToLogin}
          onData={setSetupData}
          jumpTo={forecastJump}
        />
      ) : null}

      {missing && missing.length ? (
        <MissingCard
          missing={missing}
          groups={groups}
          bookingTypes={bookingTypes}
          onAdd={addMissing}
          highlightCode={highlightMissingCode}
        />
      ) : null}

      {message ? (
        <div className="mb-5">
          {message.tone === "error" ? (
            <ErrorBanner
              actionLabel="Dismiss"
              onAction={() => setMessage(null)}
            >
              {message.text}
            </ErrorBanner>
          ) : (
            <p
              role="status"
              className="rounded-[12px] border-[0.5px] border-black/10 bg-paper px-4 py-2.5 text-[12px] text-[#3B6D11] night:border-white/10 night:bg-white/[.04] night:text-emerald-300"
            >
              {message.text}
            </p>
          )}
        </div>
      ) : null}

      <section className={CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <h2 className={CARD_TITLE_CLASS}>All Products</h2>
          <span className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
            {/* 只打开面板、本身不存东西 ⇒ 白色键，不用蓝 / 灰绿（CLAUDE.md 添加键那条）。 */}
            <button
              type="button"
              data-add-product
              aria-expanded={addOpen}
              onClick={() => setAddOpen((v) => !v)}
              className={cn(
                "cursor-pointer rounded-[7px] border-[0.5px] px-3 py-1 text-[12px] font-semibold whitespace-nowrap",
                addOpen
                  ? "border-[#1a1a1a] bg-[#1a1a1a] text-white night:border-white/30 night:bg-white/15"
                  : "border-black/25 bg-white text-[#1a1a1a] night:border-white/15 night:bg-white/[.04] night:text-white/90",
              )}
            >
              + Add product
            </button>
            <input
              type="text"
              inputMode="search"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search"
              value={search}
              placeholder="Search…"
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && search) setSearch("");
              }}
              className={cn(HEADER_SEARCH_CLASS, "max-sm:w-full")}
            />
          </span>
        </div>
        {addOpen ? (
          <AddFromRezdy
            groups={groups}
            bookingTypes={bookingTypes}
            missingCodes={missingCodes}
            onAdd={addFromRezdy}
            onUnauthorized={redirectToLogin}
          />
        ) : null}

        {needCount ? (
          // .needs-bar
          <div className="flex items-center justify-between gap-3 border-b-[0.5px] border-black/[.08] bg-[#fff4e5] px-4 py-2.5 text-[12px] text-[#7c4a1e] night:border-white/10 night:bg-amber-400/10 night:text-amber-200">
            <span>
              <b className="text-[#9a3412] night:text-amber-200">{needCount}</b>{" "}
              {needCount === 1 ? "product has" : "products have"} no category
              yet. Until one is picked, this table gives no verdict for them and
              their orders fall back to whatever was stored on the booking
              itself.
            </span>
            <button
              type="button"
              aria-pressed={showNeedsOnly}
              onClick={() => setNeedsOnly((v) => !v)}
              className={cn(
                "cursor-pointer rounded-[6px] border-[0.5px] px-3 py-1 text-[11px] font-semibold whitespace-nowrap",
                showNeedsOnly
                  ? "border-[#9a3412] bg-[#9a3412] text-white night:border-amber-400/40"
                  : "border-[#fed7aa] bg-paper text-[#9a3412] hover:bg-[#ffe9cc] night:border-amber-400/30 night:bg-white/[.04] night:text-amber-200 night:hover:bg-amber-400/10",
              )}
            >
              {showNeedsOnly ? "Show all products" : "Show only these"}
            </button>
          </div>
        ) : null}

        <div
          data-fold-tools
          className="flex flex-wrap items-center gap-3 border-b-[0.5px] border-black/[.08] px-4 py-2 text-[12px] text-[#1a1a1a] night:border-white/10 night:text-white/70"
        >
          <span>
            {sections.length} {sections.length === 1 ? "group" : "groups"}
          </span>
          <button
            type="button"
            disabled={searching || folded.size === 0}
            onClick={() => setOpened(new Set(sections.map((s) => s.key)))}
            className="cursor-pointer underline underline-offset-2 disabled:cursor-default disabled:no-underline disabled:opacity-50"
          >
            Expand all
          </button>
          <button
            type="button"
            disabled={searching || folded.size === sections.length}
            onClick={() => setOpened(new Set())}
            className="cursor-pointer underline underline-offset-2 disabled:cursor-default disabled:no-underline disabled:opacity-50"
          >
            Collapse all
          </button>
        </div>
        <ProductsTable
          folded={folded}
          onFold={toggleFold}
          renderBulkBar={({ spanned }) => (
            <BulkBar
              count={picked.size}
              spanned={spanned}
              applyDisabled={nothingChosen || tourBlocked}
              onApply={() => setBulkConfirm(true)}
              onClear={() => setPicked(new Set())}
              hint={
                nothingChosen ? (
                  <>
                    Pick a group
                    {tourTypes
                      ? ", a category or a tour type"
                      : " or a category"}{" "}
                    to apply.
                  </>
                ) : tourMixed ? (
                  <>
                    Change tour type on its own: set group and category back to
                    &ldquo;leave as is&rdquo;, or tour type back to &ldquo;leave
                    as is&rdquo;.
                  </>
                ) : tourKindMixed ? (
                  <>
                    Select only ticket products or only non-ticket products to
                    change the tour type.
                  </>
                ) : tourStale ? (
                  <>The selection changed. Pick the tour type again.</>
                ) : null
              }
            >
              <SelectMenu
                aria-label="Group for selected"
                value={String(bulkGroup)}
                options={[
                  { value: String(KEEP), label: "— group: leave as is —" },
                  { value: "", label: "— no group —" },
                  ...selectableGroups(groups, null).map((g) => ({
                    value: String(String(g.id)),
                    label: String(groupLabel(g)),
                  })),
                ]}
                onChange={(next) => setBulkGroup(next)}
                className={BULK_SELECT_CLASS}
              />
              <SelectMenu
                aria-label="Category for selected"
                value={String(bulkType)}
                options={[
                  { value: String(KEEP), label: "— category: leave as is —" },
                  { value: "", label: "— blank (falls back) —" },
                  ...bookingTypes.map((t) => ({
                    value: String(t),
                    label: String(typeLabel(t)),
                  })),
                ]}
                onChange={(next) => setBulkType(next)}
                className={BULK_SELECT_CLASS}
              />
              {tourTypes || busTourTypes ? (
                <SelectMenu
                  aria-label="Tour type for selected"
                  value={String(bulkTour)}
                  options={[
                    {
                      value: String(KEEP),
                      label: "— tour type: leave as is —",
                    },
                    { value: "", label: "— no tour type —" },
                    ...(bulkTourTypes ?? []).map((t) => ({
                      value: String(t.key),
                      label: String(t.label),
                    })),
                  ]}
                  disabled={kind === "bus"}
                  title={
                    kind === "bus"
                      ? "Tour type of bus products is set per section in Bus Manifest setup."
                      : undefined
                  }
                  onChange={(next) => setBulkTour(next)}
                  className={BULK_SELECT_CLASS}
                />
              ) : null}
            </BulkBar>
          )}
          sections={sections}
          groups={groups}
          bookingTypes={bookingTypes}
          tourTypes={tourTypes}
          busTourTypes={busTourTypes}
          picked={picked}
          busyId={busyId}
          placeholder={
            products.length === 0
              ? "Nothing here yet."
              : visibleList.length === 0
                ? "No products match."
                : null
          }
          allVisiblePicked={allVisiblePicked}
          onPick={(id, on) =>
            setPicked((set) => {
              if (!set.size && on) {
                // 工具条重新出现时几个下拉回到「保持不变」。
                setBulkGroup(KEEP);
                setBulkType(KEEP);
                setBulkTour(KEEP);
              }
              const next = new Set(set);
              if (on) next.add(id);
              else next.delete(id);
              return next;
            })
          }
          onPickAll={(on) => {
            if (on && !picked.size) {
              setBulkGroup(KEEP);
              setBulkType(KEEP);
              setBulkTour(KEEP);
            }
            setPicked((set) => {
              const next = new Set(set);
              for (const p of visibleList) {
                if (on) next.add(p.id);
                else next.delete(p.id);
              }
              return next;
            });
          }}
          onSaveRow={saveRow}
          rowSaved={rowSaved}
          busTourLabel={(p) => sectionTourTypeLabel(setupData, p)}
          onToggleActive={(p) => void toggleActive(p)}
          highlightId={highlightProductId}
          onJumpToCode={jumpToCode}
        />
      </section>

      <ProductLog version={logVersion} onUnauthorized={redirectToLogin} />
      <div className="sm:hidden">
        <HowToUse />
      </div>

      {bulkConfirm ? (
        <ConfirmDialog
          title={`Change ${picked.size} product(s)?`}
          confirmLabel="Apply"
          busyLabel="Applying…"
          danger={bulkType !== KEEP}
          onConfirm={applyBulk}
          onClose={() => setBulkConfirm(false)}
        >
          <p>
            Set{" "}
            {joinAnd(
              [
                bulkGroup !== KEEP ? `group to ${groupName(bulkGroup)}` : null,
                bulkType !== KEEP
                  ? `category to ${bulkType ? typeLabel(bulkType) : "blank (falls back)"}`
                  : null,
                bulkTour !== KEEP
                  ? `tour type to ${tourLabel(bulkTour)}`
                  : null,
              ].filter((s): s is string => !!s),
            )}{" "}
            for {picked.size} product(s)?
          </p>
          {bulkType !== KEEP ? (
            <p className={cn("font-medium text-red-700 night:text-red-300")}>
              Category drives the reports, so this changes how every order of
              these products is counted — past orders too.
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </Shell>
  );
}

/** ["a"] → "a"；["a", "b"] → "a and b"；["a", "b", "c"] → "a, b and c"。 */
function joinAnd(parts: string[]): string {
  return parts.length < 2
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function Shell({ count, children }: { count?: string; children: ReactNode }) {
  return (
    <main className="text-stone-800 night:text-white/90">
      <LegacyPageHeader title="🏷️ Products" count={count} />
      {children}
    </main>
  );
}

function HowToUse() {
  return (
    <LegacyHowTo
      title="How to use — Products"
      padY="py-3.5"
      footer={
        <>
          ⚠️ Category decides which reports a product counts in. Changing it
          changes the numbers for every order of that product, past orders
          included.
          <br />
          Product name comes from Rezdy and cannot be edited here. Use Internal
          name for our own name.
        </>
      }
    >
      <li>
        Not in this list yet (orange card, only there when something needs
        adding): pick a Group and a Category, type an Internal name if you like,
        then click Add. The row turns green &ldquo;Added ✓&rdquo; and the
        product appears in All Products. Products with no upcoming orders are
        folded under &ldquo;N more with no upcoming orders&rdquo;. Click that
        line to open it. To add several at once, tick them, pick a group and/or
        a category in the black bar, click Add selected, then confirm.
        &ldquo;Leave as is&rdquo; keeps what each row already has, and Internal
        name always comes from the row. Any that could not be added stay ticked,
        with the reason under the product name.
      </li>
      <li>
        Add product (button next to Search in All Products): for a product that
        is on Rezdy but not in this list yet, so it is set up before the first
        order comes in. The list shows the newest Rezdy products first; type a
        code or name to narrow it down. Rezdy type is for reference only, it is
        not our Category. Pick a Group and a Category, type an Internal name if
        you like, then click Add. The row turns green &ldquo;Added ✓&rdquo; and
        the product appears in All Products. When its first order comes in, the
        group and category you picked stay as they are. Products that already
        have orders are in the orange card instead. Rezdy products with
        &ldquo;test&rdquo; or &ldquo;draft&rdquo; in the name are not listed.
      </li>
      <li>
        Change one product: change its Internal name, Group, Category or Tour
        type. Changed boxes turn orange and a blue Save shows next to
        Deactivate; nothing is saved until you click Save. Saved shows in green.
        A new group moves the row under that group&rsquo;s heading. If a save
        fails, the reason shows in red and your changes stay, so you can fix
        them and click Save again. If you leave the page with changes not saved,
        the page asks first.
      </li>
      <li>
        Change many at once: tick the boxes on the left (the box in the header
        ticks every row you can see right now), pick a group and/or a category
        in the black bar, click Apply, then confirm.
      </li>
      <li>
        Tour type, ticket products: pick which Tickets - SelfDrive pill the
        product shows under on the Manifests page. Ticket products with no tour
        type show under &ldquo;No tour type yet&rdquo; there.
      </li>
      <li>
        Tour type, bus and other products: shown here for reference only. It is
        set per section in Bus Manifest setup (below), under Default tour type
        per section. Auto-send uses it, and Send tour confirmation on Manifests
        fills it in for you. A section without one is skipped by auto-send.
      </li>
      <li>
        Tour type of ticket products saves with the row&rsquo;s Save. To set
        many at once, tick only ticket products and use the tour type menu in
        the black bar.
      </li>
      <li>
        No category yet: rows with an orange left edge have no category. Click
        Show only these in the orange bar to see just them.
      </li>
      <li>
        Stop selling a product: click Deactivate. It stays in the list, greyed
        out, and Reactivate brings it back. Nothing is ever deleted on this
        page.
      </li>
      {/* 后端 `85a5d95`：照旧页面原话。 */}
      <li>
        Groups: click Groups to open it. To add a group, fill in the last row:
        Short name (letters and numbers, no spaces, for example BoulderCity),
        Display name (the name everyone sees), Category, and Order if you want a
        place other than last. Then click Add group. Reload the page to set it
        up in Manifest setup. Short name and Category cannot be changed later.
        To rename a group, change its Display name; to move it, change the
        number in Order (lower numbers come first, on every page). Then click
        the Save on that row. Deactivate hides the group from the Group list
        when you set a product&rsquo;s group. Products already in it, and their
        guests, keep showing everywhere, and Reactivate brings it back. Groups
        cannot be deleted.
      </li>
      {/* G381 TripGuru twin（Annie 2026-11-24「F1 选 C，F2 A，F3 A，动手」，原文同样稿 7vNEeMuiQYz52qePcxRd6m）。 */}
      <li data-howto-tripguru-twin>
        TripGuru twin: a Rezdy product that TripGuru also sells shows its
        TripGuru product and option under the name (&ldquo;TripGuru twin:
        PVYMNM4E Adventurous Antelope Canyon Tours › Upper Antelope
        (AACT)&rdquo;). A TripGuru product shows how many options it has; click
        the line to see each option and its Rezdy codes. Click a code to jump to
        that row. A grey code marked &ldquo;not in Products&rdquo; has no row
        here yet. &ldquo;historical orders only&rdquo; means TripGuru keeps that
        code only for old orders. This list comes from TripGuru&rsquo;s export
        and cannot be changed on this page; if a pair looks wrong, tell Leon.
      </li>
      <li>
        If a list is wider than the window, scroll it sideways to see the
        columns on the right.
      </li>
      {/* Annie 2026-11-23（后端窗口）「写进 Products 页面的 How to use 吧」：门票产品怎么设，折叠起来；后端事实 bb 核过。 */}
      <li className="list-none" data-howto-tickets>
        <details className="mt-1">
          <summary className="cursor-pointer font-semibold">
            Setting up a ticket product (Antelope etc.)
          </summary>
          <ol className="mt-1 list-decimal pl-5">
            <li>
              Find the product&rsquo;s Code in All Products (a new code shows
              first in the orange &ldquo;Not in this list yet&rdquo; card). Set
              its Category to Ticket and pick its Group.
            </li>
            <li>
              On the same row, pick its Tour type: which ticket tour it is (for
              example U-Antelope (Tsosie), U-Antelope (Brenda), U-Antelope
              (Hogan Hiking), L-Antelope (Ken&rsquo;s), L-Antelope
              (Dixie&rsquo;s), Canyon X), then click Save. The Tickets -
              SelfDrive pill on Manifests, Tickets Tracking and Auto Send all
              follow this tour type, and so do which Rezdy confirmation field is
              read and whether a waiver link is needed. With no tour type, Auto
              Send skips the order (&ldquo;No ticket tour type set for this
              product&rdquo;).
            </li>
            <li>
              Cfm #: Canyon X tickets read the Rezdy field &ldquo;Antelope
              Canyon X Confirmation #&rdquo;; the other Antelope tickets read
              &ldquo;Antelope Confirmation #&rdquo;; tours with No Cfm # needed
              ticked (the Hogan tours) need none. If the other field has a
              number instead, the row turns red and Auto Send skips it. Fix it
              in Rezdy.
            </li>
            <li>
              Brenda tickets need a waiver link on each order: on Manifests,
              fill the Waiver link column. Without it the reminder is not sent.
            </li>
            <li>
              TripGuru products have their own codes (for example PHSU5Q6F).
              Each one needs its own row here, set up the same way. TripGuru
              orders have no confirmation field, so staff type the Cfm #.
            </li>
            <li>
              The tour types themselves are in Content Studio › Tickets Reminder
              › Guest Page: + New tour adds one (name and key); ✎ Edit tour
              renames it, sets No Cfm # needed, or turns it off by unticking
              Active. Tour types are never deleted. A new tour type does not
              read either Antelope confirmation field and does not get a waiver
              link by itself; ask the office or Max to set that up.
            </li>
          </ol>
        </details>
      </li>
    </LegacyHowTo>
  );
}
