"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { HowToUse } from "@/components/ui/how-to-use";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { laToday, shiftYmd } from "@/lib/la-date";
import {
  BODY_MAX,
  busGroupTour,
  createSpecialDayCategory,
  createSpecialDays,
  dayLabel,
  fetchSpecialDayBusGroups,
  fetchSpecialDayCategories,
  fetchSpecialDayProducts,
  fetchSpecialDays,
  LUNCH_CATEGORY,
  type LunchKind,
  lunchLabel,
  MAX_RANGE_DAYS,
  pickedText,
  type ProductGroup,
  rangeDayCount,
  shortDayLabel,
  type SpecialDay,
  type SpecialDayBusGroup,
  type SpecialDayCategory,
  type SpecialDayConflict,
  type SpecialDayProduct,
  TITLE_MAX,
  updateSpecialDay,
  updateSpecialDayCategory,
} from "@/lib/special-days-api";
import { cn } from "@/lib/utils";

/*
 * G430 Content Studio › Special days（Annie 2026-12-10「430动手」；preview v2 https://claude.ai/artifact/XpB7F4oy24PP4mDJCSwFWz ）。
 * 两个标签 Days / Categories 都一直挂着（切标签不丢暂存）。先选后存：表单、勾选、类别改名 / 停用都暂存，蓝色 Save 才存；
 * 「+ Add a day」「+ Add category」灰绿只加在页面上。400 的 detail 原样红字。不加开关（Annie 没点名，10-27 规则）。
 * 数据从哪来：admin 在这里填 → special_days / special_day_categories；到哪去：客人确认页午餐区、确认邮件 / 短信、
 * Main manifest 黄框和红行、Notice（后端发）、Content Studio 底部 Action Log。
 */

export const SPECIAL_DAYS_TABS = ["Days", "Categories"] as const;
export type SpecialDaysTab = (typeof SPECIAL_DAYS_TABS)[number];

export const SPECIAL_DAYS_UNSAVED =
  "You have Special days changes you haven't saved. Leave without saving them?";

/** 右边预览要的东西（客人确认页午餐区 + 短信末尾）。 */
export interface SpecialDaysPreviewData {
  day: string | null;
  productNames: string[];
  body: string;
  /** null = 不是午餐类，菜单照旧。 */
  meals: string[] | null;
}

export const SPECIAL_DAYS_HOW_TO = [
  "Click + Add special days. Pick the dates: Pick days (choose a date, click + Add a day, repeat) or From – to for a run of days (up to 62). Each day is saved as its own line, so you can change or switch off one day later.",
  "Choose the category and Tour or Ticket. For Tour, tick the bus groups it applies to (as on the Bus Manifest, for example Page › LOWER); tick a tour name to tick all its groups. New products added to a group later are covered too. For Ticket, tick the products.",
  "Lunch options change (tours only): only bus groups whose guests choose a lunch are listed. Tick the lunch options guests can choose on those days. Guests on those days see only these; other days stay as normal.",
  "Write the Guest message. It is added to the tour confirmation email and SMS and shown on the guest confirmation page; leave it empty to show nothing. Title is for staff only.",
  "Click Save. A green ✓ Saved means guests see it from now on. Confirmations already sent are not resent.",
  "If guests on those days already chose a lunch that is no longer offered, a yellow list shows them. Their orders are not changed and staff on shift get a Notice; Main manifest marks those orders in red until the lunch is fixed.",
  "Click a line to edit it. To stop a day, set Status to Off and click Save; days can't be deleted. Show the last 12 months and switched-off days lists the older ones. Lines marked By product (old) were saved by product: open one, check the bus groups and click Save to switch it to bus groups.",
  "Categories: rename a category, add one with + Add category, or switch one off, then click Save. A switched-off category's days are no longer shown to guests or on Main manifest. Lunch options change is built in and can only be renamed.",
];

const BTN_BLUE =
  "cursor-pointer rounded-[7px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[12px] font-semibold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:border-[#d3d1c7] disabled:bg-[#e9e9e6] disabled:text-[#6b7280]";
const BTN_GREEN =
  "cursor-pointer rounded-[7px] border border-[#6b8e74] bg-[#6b8e74] px-3 py-[5px] text-[12px] font-semibold whitespace-nowrap text-white hover:bg-[#5d7d66]";
const BTN_PLAIN =
  "cursor-pointer rounded-[7px] border border-black/15 bg-transparent px-3 py-[5px] text-[12px] font-semibold whitespace-nowrap text-[#1a1a1a] hover:bg-black/[.04] night:border-white/20 night:text-white/85";
const BTN_DARK =
  "cursor-pointer rounded-[7px] border border-white/20 bg-transparent px-3 py-[5px] text-[12px] font-semibold whitespace-nowrap text-[#e2e8f0] hover:border-white/40";
const CARD =
  "rounded-[10px] border border-[#e5e7eb] bg-paper text-[12.5px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.03] night:text-white/90";
const INP =
  "rounded-[6px] border border-[#d1d5db] bg-paper px-2 py-[5px] text-[12.5px] text-[#1a1a1a] focus:border-[#1a1a1a] focus:outline-none night:border-white/15 night:bg-white/[.04] night:text-white/90";
const LBL =
  "pt-[5px] text-[12px] font-semibold text-[#57534e] night:text-white/60";
const HINT = "text-[11.5px] text-[#6b7280] night:text-white/50";
const ERR = "text-[12px] font-semibold text-[#dc2626] night:text-red-300";
const OK = "text-[12px] font-semibold text-[#16a34a] night:text-green-400";

type Note = { tone: "ok" | "error"; text: string } | null;

interface FormState {
  mode: "add" | "edit";
  id: number | null;
  dateMode: "days" | "range";
  days: string[];
  dayIn: string;
  from: string;
  to: string;
  day: string;
  category: string;
  group: ProductGroup;
  /** Ticket（和后端没有车组接口时的 Tour）勾的产品；Tour 按车组时 = 对不上任何车组的旧产品码（照样生效）。 */
  products: string[];
  /** Tour 勾的车组 key。 */
  busGroups: string[];
  /** 旧的按产品存的行：打开 Edit 后，车组清单到了，把产品对到车组预勾（只做一次）。 */
  mapped: boolean;
  lunch: string[];
  title: string;
  body: string;
  active: boolean;
}

function newForm(category: string, kinds: LunchKind[]): FormState {
  return {
    mode: "add",
    id: null,
    dateMode: "days",
    days: [],
    dayIn: "",
    from: "",
    to: "",
    day: "",
    category,
    group: "tour",
    products: [],
    busGroups: [],
    mapped: true,
    lunch: category === LUNCH_CATEGORY ? kinds.map((k) => k.key) : [],
    title: "",
    body: "",
    active: true,
  };
}

function editForm(item: SpecialDay): FormState {
  return {
    mode: "edit",
    id: item.id,
    dateMode: "days",
    days: [],
    dayIn: "",
    from: "",
    to: "",
    day: item.day,
    category: item.category_key,
    group: item.product_group,
    products: [...item.product_codes],
    busGroups: (item.bus_groups ?? []).map((g) => g.key),
    mapped: item.product_group !== "tour" || !item.product_codes.length,
    lunch: [...(item.allowed_lunch ?? [])],
    title: item.title,
    body: item.body,
    active: item.is_active,
  };
}

export function SpecialDaysPanel({
  tab,
  onDirtyChange,
  onPreview,
  onUnauthorized,
}: {
  tab: SpecialDaysTab;
  onDirtyChange: (dirty: boolean) => void;
  onPreview: (data: SpecialDaysPreviewData | null) => void;
  onUnauthorized: () => void;
}) {
  const [cats, setCats] = useState<SpecialDayCategory[] | null>(null);
  const [catsError, setCatsError] = useState("");
  const [catsKey, setCatsKey] = useState(0);
  const [daysDirty, setDaysDirty] = useState(false);
  const [catsDirty, setCatsDirty] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchSpecialDayCategories(controller.signal)
      .then((items) => {
        setCats(items);
        setCatsError("");
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setCatsError(describeError(e));
      });
    return () => controller.abort();
  }, [catsKey, onUnauthorized]);

  useEffect(
    () => onDirtyChange(daysDirty || catsDirty),
    [daysDirty, catsDirty, onDirtyChange],
  );

  return (
    <div data-special-days>
      {catsError ? (
        <p className={cn(ERR, "mb-3")}>
          Couldn&apos;t load the categories: {catsError}
        </p>
      ) : null}
      <div hidden={tab !== "Days"}>
        <DaysTab
          cats={cats}
          catsVersion={catsKey}
          onDirtyChange={setDaysDirty}
          onPreview={onPreview}
          onUnauthorized={onUnauthorized}
          visible={tab === "Days"}
        />
      </div>
      <div hidden={tab !== "Categories"}>
        {cats ? (
          <CategoriesTab
            cats={cats}
            onSaved={() => setCatsKey((k) => k + 1)}
            onDirtyChange={setCatsDirty}
            onUnauthorized={onUnauthorized}
          />
        ) : null}
      </div>
      <HowToUse title="How to use — Special days" items={SPECIAL_DAYS_HOW_TO} />
    </div>
  );
}

/* ───────────── Days ───────────── */

function DaysTab({
  cats,
  catsVersion,
  onDirtyChange,
  onPreview,
  onUnauthorized,
  visible,
}: {
  cats: SpecialDayCategory[] | null;
  /** 类别每存一次加 1：后端当场重算冲突（契约 4 条之 4），这边重读列表、收起旧冲突清单。 */
  catsVersion: number;
  onDirtyChange: (dirty: boolean) => void;
  onPreview: (data: SpecialDaysPreviewData | null) => void;
  onUnauthorized: () => void;
  visible: boolean;
}) {
  const [showPast, setShowPast] = useState(false);
  const [list, setList] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; items: SpecialDay[]; kinds: LunchKind[] }
  >({ kind: "loading" });
  const [listKey, setListKey] = useState(0);
  const [form, setForm] = useState<FormState | null>(null);
  const [base, setBase] = useState<string>("");
  const [products, setProducts] = useState<
    Partial<Record<ProductGroup, SpecialDayProduct[] | string>>
  >({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  // 冲突清单只来自保存回包；类别存过以后后端已重算，旧清单不再显示（at ≠ catsVersion）。
  const [conflictState, setConflictState] = useState<{
    at: number;
    items: SpecialDayConflict[];
  }>({ at: catsVersion, items: [] });
  const conflicts =
    conflictState.at === catsVersion ? conflictState.items : [];
  const setConflicts = (items: SpecialDayConflict[]) =>
    setConflictState({ at: catsVersion, items });
  const info = usePhoneInfo("About Special days");
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setList((l) => (l.kind === "ready" ? l : { kind: "loading" }));
    fetchSpecialDays(
      showPast
        ? { from: shiftYmd(laToday(), -365), includeInactive: true }
        : {},
      controller.signal,
    )
      .then((r) =>
        setList({ kind: "ready", items: r.items, kinds: r.lunch_kinds }),
      )
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setList({ kind: "error", message: describeError(e) });
      });
    return () => controller.abort();
  }, [showPast, listKey, catsVersion, onUnauthorized]);

  const kinds = useMemo(
    () => (list.kind === "ready" ? list.kinds : []),
    [list],
  );
  const items = useMemo(
    () => (list.kind === "ready" ? list.items : []),
    [list],
  );

  // Tour 的车组清单（每个类别读一次；Lunch 只回有午餐选择的）。后端还没有这个接口（404）⇒ 退回按产品勾。
  const [busGroupsBy, setBusGroupsBy] = useState<
    Record<string, SpecialDayBusGroup[] | string>
  >({});
  const [busUnsupported, setBusUnsupported] = useState(false);
  const busCategory =
    form && form.group === "tour" && !busUnsupported ? form.category : null;
  useEffect(() => {
    if (!busCategory || busGroupsBy[busCategory] !== undefined) return;
    const controller = new AbortController();
    fetchSpecialDayBusGroups(busCategory, controller.signal)
      .then((g) => {
        if (g === null) setBusUnsupported(true);
        else setBusGroupsBy((m) => ({ ...m, [busCategory]: g }));
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else
          setBusGroupsBy((m) => ({ ...m, [busCategory]: describeError(e) }));
      });
    return () => controller.abort();
  }, [busCategory, busGroupsBy, onUnauthorized]);
  const busMode = !!form && form.group === "tour" && !busUnsupported;
  const busRaw = busCategory ? busGroupsBy[busCategory] : undefined;

  // 旧的按产品存的行：车组清单到了，把产品对到它现在所在的车组预勾；对不上的留在 products（黄框列出、照样生效）。
  // 只是打开时的初始样子，不算没存的改动（base 跟着换）。
  useEffect(() => {
    if (!form || form.mapped) return;
    // 退回按产品 / 车组清单读不到：不对，原样留着（Save 照样能存别的字段）。
    if (busUnsupported || typeof busRaw === "string") {
      const next = { ...form, mapped: true };
      setForm(next);
      setBase((b) => (b === JSON.stringify(form) ? JSON.stringify(next) : b));
      return;
    }
    if (!Array.isArray(busRaw)) return;
    const keys = new Set(form.busGroups);
    const left: string[] = [];
    for (const code of form.products) {
      const hits = busRaw.filter((g) =>
        g.products.some((p) => p.product_code === code),
      );
      if (hits.length) hits.forEach((g) => keys.add(g.key));
      else left.push(code);
    }
    const next: FormState = {
      ...form,
      busGroups: [
        ...busRaw.filter((g) => keys.has(g.key)).map((g) => g.key),
        ...[...keys].filter((k) => !busRaw.some((g) => g.key === k)),
      ],
      products: left,
      mapped: true,
    };
    setForm(next);
    setBase((b) => (b === JSON.stringify(form) ? JSON.stringify(next) : b));
  }, [form, busRaw, busUnsupported]);

  // 这一组的产品（每组读一次）。Tour 按车组时不读。
  const group =
    form && (form.group === "ticket" || busUnsupported) ? form.group : null;
  useEffect(() => {
    if (!group || products[group] !== undefined) return;
    const controller = new AbortController();
    fetchSpecialDayProducts(group, controller.signal)
      .then((p) => setProducts((m) => ({ ...m, [group]: p })))
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setProducts((m) => ({ ...m, [group]: describeError(e) }));
      });
    return () => controller.abort();
  }, [group, products, onUnauthorized]);

  const dirty = !!form && JSON.stringify(form) !== base;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const activeCats = (cats ?? []).filter(
    (c) => c.is_active || c.key === form?.category,
  );
  const isLunch = form?.category === LUNCH_CATEGORY;
  const groupProducts = form ? products[form.group] : undefined;
  // 改旧记录时已停用的老产品也列出来（后端允许留着）。
  const editItem =
    form?.mode === "edit" ? items.find((i) => i.id === form.id) : undefined;
  const formGroup = form?.group;
  const allProducts = useMemo(() => {
    const list = Array.isArray(groupProducts) ? groupProducts : [];
    const extra = (editItem?.products ?? []).filter(
      (p) =>
        p.product_code &&
        formGroup === editItem?.product_group &&
        !list.some((x) => x.product_code === p.product_code),
    );
    return [...list, ...extra];
  }, [groupProducts, editItem, formGroup]);
  const productName = useCallback(
    (code: string) =>
      allProducts.find((p) => p.product_code === code)?.name ??
      editItem?.products.find((p) => p.product_code === code)?.name ??
      code,
    [allProducts, editItem],
  );

  // 车组：后端清单 + 改旧行时已存、后来没了的（后端放行，照样列出来）。
  const busList = useMemo(
    () => (Array.isArray(busRaw) ? busRaw : []),
    [busRaw],
  );
  const storedGone = useMemo(
    () =>
      formGroup === "tour"
        ? (editItem?.bus_groups ?? []).filter(
            (g) => !busList.some((x) => x.key === g.key),
          )
        : [],
    [editItem, busList, formGroup],
  );
  const busLabel = useCallback(
    (key: string) =>
      busList.find((g) => g.key === key)?.label ??
      storedGone.find((g) => g.key === key)?.label ??
      key,
    [busList, storedGone],
  );
  // 只发看得见的车组（换了类别、清单里没了的不发）。
  const pickedBus = useMemo(
    () =>
      !form || !busMode
        ? []
        : form.busGroups.filter(
            (k) =>
              busList.some((g) => g.key === k) ||
              storedGone.some((g) => g.key === k),
          ),
    [form, busMode, busList, storedGone],
  );

  const rangeCount =
    form && form.dateMode === "range" ? rangeDayCount(form.from, form.to) : 0;
  const rangeTooLong = rangeCount > MAX_RANGE_DAYS;
  const formDays: string[] = !form
    ? []
    : form.mode === "edit"
      ? form.day
        ? [form.day]
        : []
      : form.dateMode === "days"
        ? form.days
        : rangeCount > 0 && !rangeTooLong
          ? Array.from({ length: rangeCount }, (_, i) => shiftYmd(form.from, i))
          : [];

  // 同一天同车组（旧行：同产品）已有一条「Lunch options change」⇒ 黄字（后端取交集）。
  const dupes =
    form && isLunch
      ? items.flatMap((i) => {
          if (
            !i.is_active ||
            i.id === form.id ||
            i.category_key !== LUNCH_CATEGORY ||
            !formDays.includes(i.day)
          )
            return [];
          const theirCodes = [
            ...(i.covers_product_codes ?? []),
            ...i.product_codes,
          ];
          if (!busMode) {
            return theirCodes.some((c) => form.products.includes(c))
              ? [{ item: i, where: "" }]
              : [];
          }
          const theirKeys = (i.bus_groups ?? []).map((g) => g.key);
          const hit = pickedBus.filter(
            (k) =>
              theirKeys.includes(k) ||
              (busList
                .find((g) => g.key === k)
                ?.products.some((p) => theirCodes.includes(p.product_code)) ??
                false),
          );
          if (hit.length)
            return [{ item: i, where: hit.map(busLabel).join(", ") }];
          return form.products.some((c) => theirCodes.includes(c))
            ? [{ item: i, where: "" }]
            : [];
        })
      : [];

  // 右边预览：表单开着 ⇒ 表单的内容；没开 ⇒ 最近的一条；都没有 ⇒ 空。
  const firstDay = formDays[0] ?? null;
  const previewData = useMemo<SpecialDaysPreviewData | null>(() => {
    if (form) {
      return {
        day: firstDay,
        productNames: busMode
          ? [...pickedBus.map(busLabel), ...form.products.map(productName)]
          : form.products.map(productName),
        body: form.body,
        meals: isLunch
          ? kinds.filter((k) => form.lunch.includes(k.key)).map((k) => k.label)
          : null,
      };
    }
    const first = items.find((i) => i.is_active);
    if (!first) return null;
    return {
      day: first.day,
      productNames: [
        ...(first.bus_groups ?? []).map((g) => g.label),
        ...first.products.map((p) => p.name),
      ],
      body: first.body,
      meals: first.allowed_lunch
        ? first.allowed_lunch.map((k) => lunchLabel(k, kinds))
        : null,
    };
  }, [
    form,
    firstDay,
    isLunch,
    kinds,
    items,
    productName,
    busMode,
    pickedBus,
    busLabel,
  ]);
  useEffect(() => {
    if (visible) onPreview(previewData);
  }, [visible, previewData, onPreview]);

  function confirmDrop(): boolean {
    return (
      !dirty ||
      window.confirm("Discard the changes you haven't saved in this form?")
    );
  }

  function open(next: FormState) {
    setForm(next);
    setBase(JSON.stringify(next));
    setNote(null);
    setConflicts([]);
    requestAnimationFrame(() =>
      formRef.current?.scrollIntoView({ block: "nearest" }),
    );
  }

  function openAdd() {
    if (!confirmDrop()) return;
    const first = activeCats.find((c) => c.is_active)?.key ?? LUNCH_CATEGORY;
    open(newForm(first, kinds));
  }

  function openEdit(item: SpecialDay) {
    if (form?.id === item.id) return;
    if (!confirmDrop()) return;
    open(editForm(item));
  }

  function close() {
    if (!confirmDrop()) return;
    setForm(null);
    setBase("");
    setNote(null);
  }

  const edit = (patch: Partial<FormState>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setNote(null);
  };

  function pickCategory(key: string) {
    if (!form) return;
    const lunch = key === LUNCH_CATEGORY;
    edit({
      category: key,
      // 内置的只能用 tour（后端校验）⇒ 锁在 Tour。
      group: lunch ? "tour" : form.group,
      products: lunch && form.group !== "tour" ? [] : form.products,
      busGroups: lunch && form.group !== "tour" ? [] : form.busGroups,
      lunch: lunch
        ? form.lunch.length
          ? form.lunch
          : kinds.map((k) => k.key)
        : [],
    });
  }

  function pickGroup(g: ProductGroup) {
    if (!form || g === form.group || (isLunch && g !== "tour")) return;
    edit({ group: g, products: [], busGroups: [] });
  }

  function addDay() {
    if (!form || !form.dayIn) return;
    if (form.days.includes(form.dayIn)) {
      setNote({ tone: "error", text: "That day is already on the list." });
      return;
    }
    edit({ days: [...form.days, form.dayIn].sort(), dayIn: "" });
  }

  function problem(f: FormState): string | null {
    if (f.mode === "add") {
      if (f.dateMode === "days" && !f.days.length)
        return "Add at least one day.";
      if (f.dateMode === "range") {
        if (!f.from || !f.to) return "Pick both dates.";
        if (rangeDayCount(f.from, f.to) === 0)
          return "The end date is before the start date.";
        if (rangeTooLong) return `Pick ${MAX_RANGE_DAYS} days or fewer.`;
      }
    } else if (!f.day) return "Pick a date.";
    if (!f.category) return "Choose a category.";
    if (busMode) {
      if (!pickedBus.length && !f.products.length)
        return "Pick at least one bus group.";
    } else if (!f.products.length) return "Tick at least one product.";
    if (f.category === LUNCH_CATEGORY && !f.lunch.length)
      return "Tick at least one lunch option.";
    return null;
  }

  async function save() {
    if (!form) return;
    const bad = problem(form);
    if (bad) {
      setNote({ tone: "error", text: bad });
      return;
    }
    // Tour 按车组：bus_groups = 勾的车组，product_codes 只留对不上任何车组的旧产品（全对上发 []）。
    // 改一条按车组存过的行成 Ticket：清掉车组（后端「Bus groups are for tours only」）。
    const busField: { bus_groups?: string[] } = busMode
      ? { bus_groups: pickedBus }
      : !busUnsupported && editItem?.bus_groups?.length
        ? { bus_groups: [] }
        : {};
    const fields = {
      ...busField,
      category_key: form.category,
      product_group: form.group,
      product_codes: form.products,
      title: form.title.trim(),
      body: form.body,
      allowed_lunch: form.category === LUNCH_CATEGORY ? form.lunch : null,
    };
    setBusy(true);
    setNote(null);
    try {
      let found: SpecialDayConflict[];
      let text: string;
      if (form.mode === "add") {
        const r = await createSpecialDays(
          form.dateMode === "days"
            ? { days: form.days }
            : { date_from: form.from, date_to: form.to },
          fields,
        );
        found = r.conflicts;
        text = `✓ Saved — ${r.items.length} day(s)`;
      } else {
        const r = await updateSpecialDay(form.id as number, {
          ...fields,
          day: form.day,
          is_active: form.active,
        });
        found = r.conflicts;
        text = "✓ Saved";
      }
      setForm(null);
      setBase("");
      setConflicts(found);
      setNote({ tone: "ok", text });
      setListKey((k) => k + 1);
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      setNote({ tone: "error", text: describeError(e) });
    } finally {
      setBusy(false);
    }
  }

  const shown = items.filter((i) => showPast || i.is_active);

  return (
    <section data-sd-days>
      <p
        className={cn(
          "mb-3 text-[12px] text-[#cbd5e1] night:text-white/65",
          info.hide,
        )}
      >
        Dates when something changes for guests, such as a smaller lunch menu.
        Guests on those days see your Guest message and only the lunch options
        you tick; Main manifest shows a hint.
      </p>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center">
          <button
            type="button"
            data-sd-open-add
            onClick={openAdd}
            className={BTN_DARK}
          >
            + Add special days
          </button>
          {info.button}
        </span>
        <PhoneMore label="More options">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[#94a3b8] max-sm:text-[#1a1a1a]">
            <input
              type="checkbox"
              data-sd-show-past
              checked={showPast}
              onChange={(e) => setShowPast(e.target.checked)}
            />
            Show the last 12 months and switched-off days
          </label>
        </PhoneMore>
      </div>

      {note && !form ? (
        <p
          data-sd-note={note.tone}
          className={cn("mb-2", note.tone === "ok" ? OK : ERR)}
        >
          {note.text}
        </p>
      ) : null}
      {conflicts.length ? (
        <ConflictList conflicts={conflicts} kinds={kinds} />
      ) : null}

      {list.kind === "loading" ? (
        <p className="py-4 text-[12px] text-[#94a3b8]">Loading…</p>
      ) : list.kind === "error" ? (
        <p className={ERR}>
          Couldn&apos;t load the special days: {list.message}
        </p>
      ) : (
        <DayList
          items={shown}
          kinds={kinds}
          pickedId={form?.id ?? null}
          onPick={openEdit}
        />
      )}

      {form ? (
        <div
          ref={formRef}
          data-sd-form={form.mode}
          className={cn(CARD, "mt-3 p-3.5")}
        >
          <h4 className="mb-2.5 text-[13.5px] font-bold">
            {form.mode === "add" ? "Add special days" : "Edit special day"}
          </h4>

          {form.mode === "add" ? (
            <Row label="Dates">
              <div className="mb-1.5 inline-flex overflow-hidden rounded-[7px] border border-black/15 night:border-white/20">
                {(["days", "range"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-sd-date-mode={m}
                    aria-pressed={form.dateMode === m}
                    onClick={() => edit({ dateMode: m })}
                    className={cn(
                      "cursor-pointer px-3 py-1 text-[12px]",
                      form.dateMode === m
                        ? "bg-black/[.08] font-semibold night:bg-white/15"
                        : "text-[#6b7280] night:text-white/55",
                    )}
                  >
                    {m === "days" ? "Pick days" : "From – to"}
                  </button>
                ))}
              </div>
              {form.dateMode === "days" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      aria-label="Day"
                      data-sd-day-in
                      value={form.dayIn}
                      onChange={(e) => edit({ dayIn: e.target.value })}
                      className={INP}
                    />
                    <button
                      type="button"
                      data-sd-add-day
                      disabled={!form.dayIn}
                      onClick={addDay}
                      className={BTN_GREEN}
                    >
                      + Add a day
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" data-sd-chips>
                    {form.days.length ? (
                      form.days.map((d) => (
                        <span
                          key={d}
                          data-sd-chip={d}
                          className="inline-flex items-center gap-1 rounded-full border border-black/15 py-px pr-1 pl-2.5 text-[12px] night:border-white/20"
                        >
                          {dayLabel(d)}
                          <button
                            type="button"
                            aria-label={`Remove ${d}`}
                            onClick={() =>
                              edit({ days: form.days.filter((x) => x !== d) })
                            }
                            className="cursor-pointer px-1 text-[#6b7280]"
                          >
                            ×
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className={HINT}>No days yet.</span>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      aria-label="From"
                      data-sd-from
                      value={form.from}
                      onChange={(e) => edit({ from: e.target.value })}
                      className={INP}
                    />
                    <span className={HINT}>to</span>
                    <input
                      type="date"
                      aria-label="To"
                      data-sd-to
                      value={form.to}
                      min={form.from || undefined}
                      onChange={(e) => edit({ to: e.target.value })}
                      className={INP}
                    />
                  </div>
                  <p className={cn(HINT, "mt-1")}>
                    Saves one line per day. Up to {MAX_RANGE_DAYS} days.
                  </p>
                  {rangeTooLong ? (
                    <p data-sd-range-error className={ERR}>
                      Pick {MAX_RANGE_DAYS} days or fewer.
                    </p>
                  ) : null}
                </>
              )}
            </Row>
          ) : (
            <Row label="Date">
              <input
                type="date"
                aria-label="Date"
                data-sd-edit-day
                value={form.day}
                onChange={(e) => edit({ day: e.target.value })}
                className={INP}
              />{" "}
              <span className={HINT}>Editing changes this day only.</span>
            </Row>
          )}

          <Row label="Category">
            <select
              data-sd-category
              value={form.category}
              onChange={(e) => pickCategory(e.target.value)}
              className={INP}
            >
              {activeCats.map((c) => (
                <option key={c.key} value={c.key} disabled={!c.is_active}>
                  {c.label}
                  {c.is_active ? "" : " (off)"}
                </option>
              ))}
            </select>
          </Row>

          <Row label="Tour / Ticket" phoneHidden={isLunch}>
            <div className="inline-flex overflow-hidden rounded-[7px] border border-black/15 night:border-white/20">
              {(["tour", "ticket"] as const).map((g) => {
                const locked = isLunch && g !== "tour";
                return (
                  <button
                    key={g}
                    type="button"
                    data-sd-group={g}
                    aria-pressed={form.group === g}
                    aria-disabled={locked || undefined}
                    disabled={locked}
                    onClick={() => pickGroup(g)}
                    className={cn(
                      "px-3 py-1 text-[12px]",
                      locked
                        ? "cursor-not-allowed opacity-35"
                        : "cursor-pointer",
                      form.group === g
                        ? "bg-black/[.08] font-semibold night:bg-white/15"
                        : "text-[#6b7280] night:text-white/55",
                    )}
                  >
                    {g === "tour" ? "Tour" : "Ticket"}
                  </button>
                );
              })}
            </div>
            {isLunch ? (
              <p data-sd-tour-only className={cn(HINT, "mt-1")}>
                Lunch options change is for tours only.
              </p>
            ) : null}
          </Row>

          {busMode ? (
            <Row label="Bus groups">
              {typeof busRaw === "string" ? (
                <p className={ERR}>
                  Couldn&apos;t load the bus groups: {busRaw}
                </p>
              ) : busRaw === undefined || !form.mapped ? (
                <p className={HINT}>Loading…</p>
              ) : (
                <BusGroupPicker
                  groups={busList}
                  gone={storedGone}
                  picked={form.busGroups}
                  onChange={(busGroups) => edit({ busGroups })}
                  isLunch={isLunch}
                  wasByProduct={
                    !!editItem &&
                    editItem.product_group === "tour" &&
                    !(editItem.bus_groups ?? []).length &&
                    editItem.product_codes.length > 0
                  }
                  leftovers={form.products.map((code) => ({
                    code,
                    name: productName(code),
                  }))}
                  onDropLeftover={(code) =>
                    edit({ products: form.products.filter((c) => c !== code) })
                  }
                />
              )}
            </Row>
          ) : (
          <Row label="Products">
            {typeof groupProducts === "string" ? (
              <p className={ERR}>
                Couldn&apos;t load the products: {groupProducts}
              </p>
            ) : groupProducts === undefined ? (
              <p className={HINT}>Loading…</p>
            ) : allProducts.length ? (
              <div data-sd-products className="flex flex-col gap-0.5">
                {allProducts.map((p) => (
                  <label
                    key={p.product_code}
                    className="inline-flex cursor-pointer items-start gap-1.5"
                  >
                    <input
                      type="checkbox"
                      className="mt-[3px]"
                      data-sd-product={p.product_code}
                      checked={form.products.includes(p.product_code)}
                      onChange={(e) =>
                        edit({
                          products: e.target.checked
                            ? [...form.products, p.product_code]
                            : form.products.filter((c) => c !== p.product_code),
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className={HINT}>No active products in this group.</p>
            )}
          </Row>
          )}

          {isLunch ? (
            <Row label="Lunch offered">
              <div data-sd-lunch className="flex flex-wrap gap-x-3">
                {kinds.map((k) => (
                  <label
                    key={k.key}
                    className="inline-flex cursor-pointer items-center gap-1.5"
                  >
                    <input
                      type="checkbox"
                      data-sd-meal={k.key}
                      checked={form.lunch.includes(k.key)}
                      onChange={(e) =>
                        edit({
                          lunch: e.target.checked
                            ? kinds
                                .map((x) => x.key)
                                .filter(
                                  (x) => x === k.key || form.lunch.includes(x),
                                )
                            : form.lunch.filter((x) => x !== k.key),
                        })
                      }
                    />
                    {k.label}
                  </label>
                ))}
              </div>
              <p className={cn(HINT, "mt-1")}>
                Guests on these days see only the ticked options. Tick at least
                one.
              </p>
            </Row>
          ) : null}

          <Row label="Title">
            <input
              type="text"
              data-sd-title
              value={form.title}
              maxLength={TITLE_MAX}
              onChange={(e) => edit({ title: e.target.value })}
              className={cn(INP, "w-full")}
            />
            <p className={cn(HINT, "mt-1")}>
              For staff only (list and Main manifest).
            </p>
          </Row>

          <Row label="Guest message">
            <textarea
              data-sd-body
              value={form.body}
              maxLength={BODY_MAX}
              rows={4}
              onChange={(e) => edit({ body: e.target.value })}
              className={cn(INP, "w-full resize-y")}
            />
            <p className={cn(HINT, "mt-1")}>
              Shown in the tour confirmation email and SMS, and on the guest
              confirmation page. Leave it empty to show nothing.
            </p>
          </Row>

          {form.mode === "edit" ? (
            <Row label="Status">
              <select
                data-sd-status
                value={form.active ? "on" : "off"}
                onChange={(e) => edit({ active: e.target.value === "on" })}
                className={INP}
              >
                <option value="on">Active</option>
                <option value="off">Off (guests stop seeing it)</option>
              </select>
            </Row>
          ) : null}

          {dupes.length ? (
            <p
              data-sd-dupe
              className="mb-2.5 rounded-[8px] border border-[#f1d58a] bg-[#fff8e1] px-2.5 py-1.5 text-[12px] text-[#6b4e00]"
            >
              {dupes
                .map(
                  ({ item: d, where }) =>
                    `${shortDayLabel(d.day)} already has a Lunch options change${
                      where ? ` for ${where}` : ""
                    } (${(d.allowed_lunch ?? [])
                      .map((k) => lunchLabel(k, kinds))
                      .join(", ")}).`,
                )
                .join(" ")}{" "}
              {busMode
                ? "Guests get only the lunch both allow."
                : "Guests will only see options ticked in both."}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-sd-save
              disabled={busy || !form.mapped}
              onClick={() => void save()}
              className={BTN_BLUE}
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              data-sd-cancel
              disabled={busy}
              onClick={close}
              className={BTN_PLAIN}
            >
              Cancel
            </button>
            {note ? (
              <span
                data-sd-note={note.tone}
                className={note.tone === "ok" ? OK : ERR}
              >
                {note.text}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Row({
  label,
  children,
  phoneHidden,
}: {
  label: string;
  children: ReactNode;
  /** 手机上不显示（Lunch options change 时 Tour / Ticket 锁死在 Tour，只多占一行）。 */
  phoneHidden?: boolean;
}) {
  return (
    <div
      data-sd-row-label={label}
      className={cn(
        "mb-2.5 grid grid-cols-[118px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 max-sm:grid-cols-1",
        phoneHidden && "max-sm:hidden",
      )}
    >
      <span className={LBL}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * Tour 的车组勾选（preview 97DJcyL9 v2 第 1、3 节）：照后端顺序（label 字母序）；同一个团有几节时按 manifest_id 归组，
 * 加一行团名「<团> (all)」= 一次勾上 / 去掉这团列出的全部节（只是快捷，存的仍是一节一节）。勾选只放在页面上，按 Save 才存。
 */
function BusGroupPicker({
  groups,
  gone,
  picked,
  onChange,
  isLunch,
  wasByProduct,
  leftovers,
  onDropLeftover,
}: {
  groups: SpecialDayBusGroup[];
  /** 改旧行时已存、清单里已经没了的车组（后端放行）。 */
  gone: { key: string; label: string }[];
  picked: string[];
  onChange: (keys: string[]) => void;
  isLunch: boolean;
  wasByProduct: boolean;
  leftovers: { code: string; name: string }[];
  onDropLeftover: (code: string) => void;
}) {
  const tours: { id: number; name: string; items: SpecialDayBusGroup[] }[] =
    [];
  for (const g of groups) {
    const t = tours.find((x) => x.id === g.manifest_id);
    if (t) t.items.push(g);
    else
      tours.push({ id: g.manifest_id, name: busGroupTour(g.label), items: [g] });
  }
  const order = [...groups.map((g) => g.key), ...gone.map((g) => g.key)];
  const set = (keys: string[], on: boolean) => {
    const next = new Set(picked);
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
    onChange([
      ...order.filter((k) => next.has(k)),
      ...[...next].filter((k) => !order.includes(k)),
    ]);
  };
  const box = (key: string, label: string, indent: boolean) => (
    <label
      key={key}
      className={cn(
        "inline-flex cursor-pointer items-start gap-1.5",
        indent && "pl-[22px]",
      )}
    >
      <input
        type="checkbox"
        className="mt-[3px]"
        data-sd-bus-group={key}
        checked={picked.includes(key)}
        onChange={(e) => set([key], e.target.checked)}
      />
      {label}
    </label>
  );
  return (
    <div data-sd-bus-groups>
      {wasByProduct ? (
        <p data-sd-was-by-product className={cn(HINT, "mb-1.5")}>
          This day was saved by product. The bus groups these products are in
          are ticked. Check them and click Save to switch it to bus groups.
        </p>
      ) : null}
      {groups.length || gone.length ? (
        <div className="flex flex-col gap-0.5">
          {tours.map((t) => {
            if (t.items.length === 1) {
              const g = t.items[0];
              return box(g.key, g.label, false);
            }
            const keys = t.items.map((g) => g.key);
            const n = keys.filter((k) => picked.includes(k)).length;
            return (
              <div key={`tour-${t.id}`} className="flex flex-col gap-0.5">
                <label className="inline-flex cursor-pointer items-start gap-1.5 font-bold">
                  <input
                    type="checkbox"
                    className="mt-[3px]"
                    data-sd-bus-tour={t.id}
                    checked={n === keys.length}
                    ref={(el) => {
                      if (el) el.indeterminate = n > 0 && n < keys.length;
                    }}
                    onChange={(e) => set(keys, e.target.checked)}
                  />
                  {t.name}{" "}
                  <span className="font-normal text-[#6b7280] night:text-white/50">
                    (all)
                  </span>
                </label>
                {t.items.map((g) => box(g.key, g.label, true))}
              </div>
            );
          })}
          {/* 已存、清单里没了的（后端 label「Bus group <key> (no longer on Bus Manifest)」，不再限制客人）：照原样显示，✕ 只在页面上拿掉。 */}
          {gone
            .filter((g) => picked.includes(g.key))
            .map((g) => (
              <span
                key={g.key}
                data-sd-bus-gone={g.key}
                className="inline-flex items-start gap-1.5 text-[#6b7280] night:text-white/55"
              >
                {g.label}
                <button
                  type="button"
                  aria-label={`Remove ${g.label}`}
                  onClick={() => set([g.key], false)}
                  className="cursor-pointer px-0.5 font-bold"
                >
                  ✕
                </button>
              </span>
            ))}
        </div>
      ) : (
        <p className={HINT}>
          {isLunch
            ? "No bus groups with a lunch choice."
            : "No active bus groups."}
        </p>
      )}
      <p data-sd-bus-hint className={cn(HINT, "mt-1")}>
        {isLunch
          ? "Only bus groups whose guests choose a lunch are listed."
          : "All bus groups on the Bus Manifest. Shuttles are not listed."}
      </p>
      {leftovers.length ? (
        <div
          data-sd-leftovers
          className="mt-1.5 rounded-[6px] border border-[#f1d58a] bg-[#fff8e1] px-2 py-1 text-[12px] text-[#92400e]"
        >
          Still by product (not in any bus group now):{" "}
          {leftovers.map((p, i) => (
            <span key={p.code} data-sd-leftover={p.code}>
              {i ? ", " : ""}
              {p.name}{" "}
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => onDropLeftover(p.code)}
                className="cursor-pointer px-0.5 font-bold"
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DayList({
  items,
  kinds,
  pickedId,
  onPick,
}: {
  items: SpecialDay[];
  kinds: LunchKind[];
  pickedId: number | null;
  onPick: (item: SpecialDay) => void;
}) {
  // 后端带 bus_groups 字段 ⇒ 已经按车组了：列名改「Bus groups」，按产品存的 Tour 旧行挂「By product (old)」。
  const byBus = items.some((i) => i.bus_groups !== undefined);
  if (!items.length)
    return (
      <p data-sd-empty className="py-4 text-[12px] text-[#94a3b8]">
        No special days yet. Click + Add special days to add one.
      </p>
    );
  return (
    <div className={cn(CARD, "overflow-hidden")}>
      <table data-sd-list className="w-full border-collapse max-sm:block">
        <thead className="max-sm:hidden">
          <tr className="bg-black/[.03] text-left text-[11px] text-[#57534e] night:bg-white/[.04] night:text-white/55">
            <th className="px-2.5 py-2 font-semibold whitespace-nowrap">
              Date
            </th>
            <th className="px-2.5 py-2 font-semibold">Category</th>
            <th className="px-2.5 py-2 font-semibold">
              {byBus ? "Bus groups" : "Products"}
            </th>
            <th className="px-2.5 py-2 font-semibold whitespace-nowrap">
              Lunch offered
            </th>
            <th className="px-2.5 py-2 font-semibold">Title</th>
            <th className="px-2.5 py-2" />
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {items.map((i) => (
            <tr
              key={i.id}
              data-sd-row={i.id}
              data-sd-day={i.day}
              data-sd-off={i.is_active ? undefined : ""}
              onClick={() => onPick(i)}
              className={cn(
                "cursor-pointer border-t border-black/[.06] align-top night:border-white/[.06]",
                "max-sm:grid max-sm:gap-0.5 max-sm:px-2.5 max-sm:py-2",
                pickedId === i.id
                  ? "bg-[#fff3cd] night:bg-amber-400/15"
                  : "hover:bg-black/[.025] night:hover:bg-white/[.03]",
                !i.is_active && "text-[#9ca3af] night:text-white/35",
              )}
            >
              <td className="px-2.5 py-2 font-semibold whitespace-nowrap max-sm:p-0">
                {dayLabel(i.day)}
                {i.is_active ? null : (
                  <span className="ml-1.5 text-[11px] font-normal">(off)</span>
                )}
              </td>
              <td className="px-2.5 py-2 max-sm:p-0">
                <span
                  className={cn(
                    "inline-block rounded-[4px] px-1.5 text-[11px] whitespace-nowrap",
                    i.category_key === LUNCH_CATEGORY
                      ? "bg-[#fff7ed] text-[#9a3412]"
                      : "bg-[#eef2ff] text-[#3730a3]",
                  )}
                >
                  {i.category_label}
                </span>
                <span className="ml-1.5 text-[11px] text-[#6b7280] night:text-white/45">
                  {i.product_group === "tour" ? "Tour" : "Ticket"}
                </span>
              </td>
              <td
                data-sd-where
                className="px-2.5 py-2 max-sm:p-0 max-sm:text-[11.5px] max-sm:text-[#57534e]"
              >
                {[
                  ...(i.bus_groups ?? []).map((g) => g.label),
                  ...(byBus &&
                  i.product_group === "tour" &&
                  !(i.bus_groups ?? []).length
                    ? []
                    : i.products.map((p) => p.name || p.product_code)),
                ].join(", ")}
                {byBus &&
                i.product_group === "tour" &&
                !(i.bus_groups ?? []).length &&
                i.products.length ? (
                  <>
                    <span
                      data-sd-by-product
                      className="mr-1 inline-block rounded-[4px] border border-dashed border-[#cbd5e1] bg-[#f3f4f6] px-1.5 text-[11px] whitespace-nowrap text-[#6b7280] night:bg-white/10 night:text-white/60"
                    >
                      By product (old)
                    </span>
                    {i.products.map((p) => p.name || p.product_code).join(", ")}
                  </>
                ) : null}
              </td>
              <td className="px-2.5 py-2 max-sm:p-0">
                {i.allowed_lunch ? (
                  <span className="font-semibold whitespace-nowrap text-[#166534] night:text-green-400">
                    <span className="sm:hidden">Lunch offered: </span>
                    {i.allowed_lunch
                      .map((k) => lunchLabel(k, kinds))
                      .join(", ")}
                  </span>
                ) : (
                  <span className="text-[#9ca3af] max-sm:hidden">—</span>
                )}
              </td>
              <td className="px-2.5 py-2 max-sm:p-0">{i.title}</td>
              <td className="px-2.5 py-2 text-right max-sm:hidden">
                <span className="text-[12px] font-semibold text-[#2563eb] night:text-sky-300">
                  Edit
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 保存回包里的冲突：黄框，按天分，单号点了去 Main manifest 那天那一单。 */
function ConflictList({
  conflicts,
  kinds,
}: {
  conflicts: SpecialDayConflict[];
  kinds: LunchKind[];
}) {
  const byDay = new Map<string, SpecialDayConflict[]>();
  for (const c of conflicts) byDay.set(c.day, [...(byDay.get(c.day) ?? []), c]);
  const days = [...byDay.keys()].sort();
  return (
    <div
      data-sd-conflicts
      className="mb-3 rounded-[8px] border border-[#f1d58a] bg-[#fff8e1] px-3 py-2 text-[12px] leading-[1.55] text-[#5c4400]"
    >
      <b>
        {conflicts.length} order{conflicts.length === 1 ? "" : "s"} on these
        days already chose a lunch that is no longer offered.
      </b>{" "}
      They were not changed and nothing was resent. Staff on shift got a Notice.
      {days.map((d) => (
        <div key={d} data-sd-conflict-day={d}>
          {shortDayLabel(d)} ·{" "}
          {(byDay.get(d) ?? []).map((c, i) => (
            <span key={`${c.order_number}|${c.product_code}`}>
              {i ? " · " : ""}
              <a
                href={`/manifests?${new URLSearchParams({ date: c.day, tab: "bus", order: c.order_number }).toString()}`}
                className="font-semibold underline"
              >
                {c.order_number}
              </a>{" "}
              {c.guest_name} — {pickedText(c.picked, kinds) || "no lunch"}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ───────────── Categories ───────────── */

interface CatDraft {
  key: string | null;
  label: string;
  is_active: boolean;
  is_builtin: boolean;
}

function CategoriesTab({
  cats,
  onSaved,
  onDirtyChange,
  onUnauthorized,
}: {
  cats: SpecialDayCategory[];
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onUnauthorized: () => void;
}) {
  const saved = useMemo<CatDraft[]>(
    () =>
      cats.map((c) => ({
        key: c.key,
        label: c.label,
        is_active: c.is_active,
        is_builtin: c.is_builtin,
      })),
    [cats],
  );
  const [rows, setRows] = useState<CatDraft[]>(saved);
  useEffect(() => setRows(saved), [saved]);
  const [addLabel, setAddLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const set = (i: number, patch: Partial<CatDraft>) => {
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setNote(null);
  };

  function add() {
    const label = addLabel.trim();
    if (!label) return;
    if (
      rows.some((r) => r.label.trim().toLowerCase() === label.toLowerCase())
    ) {
      setNote({ tone: "error", text: "That category is already on the list." });
      return;
    }
    setRows((r) => [
      ...r,
      { key: null, label, is_active: true, is_builtin: false },
    ]);
    setAddLabel("");
    setNote(null);
  }

  async function save() {
    if (rows.some((r) => !r.label.trim())) {
      setNote({ tone: "error", text: "A category needs a name." });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      for (const r of rows) {
        if (r.key === null) {
          const made = await createSpecialDayCategory(r.label.trim());
          if (!r.is_active)
            await updateSpecialDayCategory(made.key, { is_active: false });
          continue;
        }
        const was = saved.find((s) => s.key === r.key);
        if (!was) continue;
        const patch: { label?: string; is_active?: boolean } = {};
        if (was.label !== r.label.trim()) patch.label = r.label.trim();
        if (!r.is_builtin && was.is_active !== r.is_active)
          patch.is_active = r.is_active;
        if (Object.keys(patch).length)
          await updateSpecialDayCategory(r.key, patch);
      }
      setNote({ tone: "ok", text: "✓ Saved" });
      onSaved();
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      setNote({ tone: "error", text: describeError(e) });
      // 前面几条可能已经存上了：重新读一次，以后端为准。
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-sd-cats>
      <div className={cn(CARD, "overflow-hidden")}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-black/[.03] text-left text-[11px] text-[#57534e] night:bg-white/[.04] night:text-white/55">
              <th className="px-2.5 py-2 font-semibold">Category</th>
              <th className="px-2.5 py-2 font-semibold max-sm:hidden">
                Used for
              </th>
              <th className="px-2.5 py-2 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const was = saved.find((s) => s.key === r.key);
              const changed = !was || JSON.stringify(was) !== JSON.stringify(r);
              return (
                <tr
                  key={r.key ?? `new-${i}`}
                  data-sd-cat={r.key ?? "new"}
                  className={cn(
                    "border-t border-black/[.06] align-middle night:border-white/[.06]",
                    changed && "bg-[#fff3cd] night:bg-amber-400/10",
                  )}
                >
                  <td className="px-2.5 py-2">
                    <input
                      type="text"
                      aria-label="Category name"
                      data-sd-cat-label
                      value={r.label}
                      maxLength={60}
                      onChange={(e) => set(i, { label: e.target.value })}
                      className={cn(INP, "w-[220px] max-w-full")}
                    />
                    {r.is_builtin ? (
                      <span className={cn(HINT, "ml-1.5")}>Built-in</span>
                    ) : null}
                    {changed ? (
                      <span className="ml-1.5 text-[11px] font-semibold text-[#b45309]">
                        Not saved
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2 max-sm:hidden">
                    {r.is_builtin
                      ? "Text + which lunch options guests can pick"
                      : "Text only"}
                  </td>
                  <td className="px-2.5 py-2">
                    {r.is_builtin ? (
                      <span data-sd-cat-builtin>
                        Active{" "}
                        <span className={HINT}>
                          (can&apos;t be switched off)
                        </span>
                      </span>
                    ) : (
                      <select
                        aria-label="Status"
                        data-sd-cat-status
                        value={r.is_active ? "on" : "off"}
                        onChange={(e) =>
                          set(i, { is_active: e.target.value === "on" })
                        }
                        className={INP}
                      >
                        <option value="on">Active</option>
                        <option value="off">Off</option>
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="New category"
          data-sd-cat-new
          placeholder="e.g. Park hours change"
          value={addLabel}
          maxLength={60}
          onChange={(e) => setAddLabel(e.target.value)}
          className={INP}
        />
        <button
          type="button"
          data-sd-cat-add
          disabled={!addLabel.trim()}
          onClick={add}
          className={BTN_GREEN}
        >
          + Add category
        </button>
        <span className="flex-1" />
        <button
          type="button"
          data-sd-cat-save
          disabled={busy || !dirty}
          onClick={() => void save()}
          className={BTN_BLUE}
        >
          {busy ? "Saving…" : "Save"}
        </button>
        {note ? (
          <span
            data-sd-cat-note={note.tone}
            className={note.tone === "ok" ? OK : ERR}
          >
            {note.text}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-[11.5px] text-[#94a3b8]">
        A category that is switched off can&apos;t be picked for new days, and
        its days are no longer shown to guests or on Main manifest. Switch it
        back on to show them again.
      </p>
    </section>
  );
}

/** 右边：客人确认页午餐区 + 确认短信末尾（只是示意，以后端为准）。 */
export function SpecialDaysPreview({
  data,
}: {
  data: SpecialDaysPreviewData | null;
}) {
  if (!data)
    return (
      <p className="py-10 text-center text-[12px] text-[#1a1a1a] night:text-white/35">
        Add a special day to see what guests get.
      </p>
    );
  const body = data.body.trim();
  return (
    <div data-sd-preview className="flex flex-col gap-3 text-[#1a1a1a]">
      <div className="rounded-[12px] bg-white p-3.5 text-[13px] shadow-[0_1px_4px_rgba(0,0,0,.08)] night:bg-white/[.06] night:text-white/90">
        <p className="mb-1 text-[14px] font-bold">
          Guest confirmation page — Lunch
        </p>
        <p className="mb-2 text-[11.5px] text-[#6b7280] night:text-white/50">
          {data.day ? dayLabel(data.day) : "Pick a date"}
          {data.productNames.length ? ` · ${data.productNames.join(", ")}` : ""}
        </p>
        {body ? (
          <p
            data-sd-preview-body
            className="mb-1 rounded-[4px] border-l-[3px] border-[#f59e0b] bg-[#fffbeb] px-2.5 py-1.5 text-[12.5px] whitespace-pre-line night:bg-amber-400/10"
          >
            📢 {body}
          </p>
        ) : null}
        {body ? (
          <p className="mb-2 text-[11px] text-[#6b7280] night:text-white/45">
            Email: the same text in a box under the lunch note.
          </p>
        ) : null}
        {data.meals === null ? (
          <p className="text-[12px] text-[#6b7280] night:text-white/50">
            Lunch options stay as usual.
          </p>
        ) : data.meals.length ? (
          data.meals.map((m) => (
            <div
              key={m}
              data-sd-preview-meal={m}
              className="mb-1.5 flex items-center justify-between rounded-[8px] border border-[#e5e7eb] px-2.5 py-1.5 night:border-white/10"
            >
              <span>{m} Sandwich</span>
              <span className="text-[#6b7280]">− 0 +</span>
            </div>
          ))
        ) : (
          <p className="text-[12px] font-semibold text-[#dc2626]">
            Tick at least one lunch option.
          </p>
        )}
      </div>
      {body ? (
        <div className="rounded-[10px] bg-[#f2f2f7] p-2.5 text-[12px]">
          <p className="mb-1.5 text-center text-[10px] text-[#6b7280]">
            Tour confirmation SMS — added at the end
          </p>
          <div className="rounded-[14px_14px_14px_4px] bg-[#e5e5ea] px-3 py-2 whitespace-pre-line">
            {
              "Hi Jane, your tour is confirmed. Please confirm your pickup and select your lunch option: https://…\n\n"
            }
            {body}
          </div>
        </div>
      ) : null}
    </div>
  );
}
