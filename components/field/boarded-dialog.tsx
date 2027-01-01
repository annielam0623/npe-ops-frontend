"use client";

import { useEffect, useRef, useState } from "react";

import {
  type Boarding,
  fieldError,
  type FieldGuest,
  saveAllBoarded,
  saveBoarding,
} from "@/lib/field-api";
import { cn } from "@/lib/utils";

/** 这次要标的：都是车上还没标过的客人。 */
export interface BoardedAsk {
  rest: FieldGuest[];
  /** relay 司机标了 No show 的：列出来，没上车的点 No show，其余当作在车上。 */
  relay: FieldGuest[];
  /** 车上已经标了 No show 的：列出来给导游对，不改。 */
  marked: FieldGuest[];
}

const seats = (list: FieldGuest[]) =>
  list.reduce((n, g) => n + (g.seat_pax || 0), 0);

/** 车上已经标过的（Boarded / No show）不问也不改。 */
export function boardedAsk<G extends FieldGuest>(
  guests: G[],
  markOf: (g: G) => Boarding,
): BoardedAsk {
  const open = guests.filter((g) => !markOf(g));
  return {
    rest: open.filter((g) => g.relay_status !== "no_show"),
    relay: open.filter((g) => g.relay_status === "no_show"),
    marked: guests.filter((g) => markOf(g) === "no_show"),
  };
}

/**
 * 按 All guests boarded 以后的确认框，导游页和司兼导页共用。按 Yes, confirm 才存。
 * 先让导游对一遍 No show 标全了没有（Annie 2026-12-31「要让导游先确认是否还有no show没有标记上」）。
 * 有 relay 没接到的客人就列在里面，只点没上车的（Annie 2026-12-31「导游只需要去标记出真正no show的客人就可以确认剩下的都上车了」）。
 */
export function BoardedDialog({
  base,
  ask,
  guests,
  hidden,
  onMarked,
  onChanged,
  onClose,
}: {
  base: string;
  ask: BoardedAsk;
  /** 名单现在的样子：弹框开着时重读过，酒店以它为准。 */
  guests: FieldGuest[];
  /** 按团关掉的项：名字关了写单号，都关了写 Guest。 */
  hidden: readonly string[];
  onMarked: (ids: number[], state: "boarded" | "no_show") => void;
  /** 重读名单。 */
  onChanged: () => void;
  onClose: () => void;
}) {
  const [now, setNow] = useState(ask);
  const [away, setAway] = useState<ReadonlySet<number>>(new Set());
  /** 存的同时 relay 司机刚标的，再问一次。 */
  const [late, setLate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 这个弹框里已经存好的 No show：一键那步失败再按一次时不重复存。 */
  const saved = useRef(new Set<number>());
  const box = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!box.current?.open) box.current?.showModal();
    title.current?.focus();
  }, [late]);

  const noShow = now.relay.filter((g) => away.has(g.id));
  const onBoard = now.relay.filter((g) => !away.has(g.id));
  /** 已经标的 + 在这里刚点的。 */
  const listed = [...now.marked, ...noShow];
  const n = seats([...now.rest, ...onBoard]);

  const showName = !hidden.includes("name");
  const showOrder = !hidden.includes("order");
  const label = (g: FieldGuest) =>
    showName ? g.guide_name : showOrder ? g.order_number : "Guest";
  const hotel = (g: FieldGuest) =>
    (guests.find((x) => x.id === g.id) ?? g).pickup_location;

  function toggle(id: number) {
    setAway((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function cancel() {
    // 存过一半、或者不知道存没存上：名单照后端现在的写。
    if (error || saved.current.size) onChanged();
    onClose();
  }

  /** 先存 No show，全部存好才一键 Boarded；哪一步失败都停在这里，没上车的不会被标成 Boarded。 */
  async function confirm() {
    setBusy(true);
    setError(null);
    const done = saved.current;
    try {
      for (const g of noShow) {
        if (done.has(g.id)) continue;
        await saveBoarding(base, g.id, "no_show");
        done.add(g.id);
        onMarked([g.id], "no_show");
      }
      // 存好 No show 以后又取消的：一键接口不动已经标过的，要单独改回 Boarded。
      for (const g of onBoard) {
        if (!done.has(g.id)) continue;
        await saveBoarding(base, g.id, "boarded");
        done.delete(g.id);
        onMarked([g.id], "boarded");
      }
      let again: FieldGuest[] = [];
      if (now.rest.length || onBoard.length) {
        const r = await saveAllBoarded(
          base,
          now.rest.map((g) => g.id),
          onBoard.map((g) => g.id),
        );
        onMarked(r.marked ?? [], "boarded");
        again = now.rest.filter((g) => r.relay_no_show?.includes(g.id));
        // 有跳过的，或者 relay No show 的改成在车上（餐算回来）⇒ 合计要跟着变。
        if (r.skipped?.length || onBoard.some((g) => g.lunch.has_lunch)) {
          onChanged();
        }
      }
      if (!again.length) {
        onClose();
        return;
      }
      done.clear();
      setNow({
        rest: [],
        relay: again,
        marked: [...now.marked, ...noShow],
      });
      setAway(new Set());
      setLate(true);
    } catch (e) {
      setError(fieldError(e, "Could not save. Try again."));
    }
    setBusy(false);
  }

  return (
    <dialog
      ref={box}
      className="dlg"
      aria-labelledby="boarded-dlg-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
    >
      <h2 id="boarded-dlg-title" ref={title} tabIndex={-1}>
        Did you mark every No show?
      </h2>
      {listed.length ? (
        <p className="dlg-ns">
          Marked No show:{" "}
          {listed.map((g) => `${label(g)} · ${g.pax} pax`).join(", ")}
        </p>
      ) : (
        <p>No one is marked No show yet.</p>
      )}
      {now.relay.length ? (
        <>
          <p className="dlg-hint">
            These guests were {late ? "just " : ""}marked No show by relay.
            Please make sure they are on the bus now, and the rest of the guests
            are all on board.
          </p>
          <ul>
            {now.relay.map((g) => (
              <li key={g.id} className="dlg-who" data-ask={g.id}>
                <div>
                  <b>{label(g)}</b>
                  <span>
                    {[`${g.pax} pax`, hotel(g)].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <div className="g-mark">
                  <button
                    type="button"
                    className="b-no"
                    aria-pressed={away.has(g.id)}
                    aria-label={`No show, ${label(g)}`}
                    disabled={busy}
                    onClick={() => toggle(g.id)}
                  >
                    No show
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className={cn("dlg-sum", now.relay.length && "dlg-line")}>
        <p>
          {[
            now.relay.length
              ? ""
              : listed.length
                ? "All other guests are sitting in the bus now."
                : "All guests are sitting in the bus now.",
            n ? `${n} guest${n === 1 ? "" : "s"} will be marked Boarded.` : "",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      </div>
      {error ? (
        <p className="dlg-err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dlg-keys">
        <button type="button" disabled={busy} onClick={cancel}>
          Not yet
        </button>
        <button
          type="button"
          className="dlg-ok"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy ? "Saving…" : "Yes, confirm"}
        </button>
      </div>
    </dialog>
  );
}
