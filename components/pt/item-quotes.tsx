"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { createPtQuote, fetchItemPtQuotes } from "@/lib/pt-api";
import { cn } from "@/lib/utils";
import type { PtQuoteSummary } from "@/types/pt";

import {
  BLUE_BUTTON,
  LINK,
  ptQuoteHref,
  shortStamp,
  tripDates,
} from "./config";

/**
 * My Workspace 任务页里的 Private Tour 报价（G83）：这条任务的报价（草稿 / 已发），点开进同一个编辑页；
 * + New quote = POST {item_id}（同一条任务再挂一张）。
 */
export function PtItemQuotes({
  itemId,
  onUnauthorized,
}: {
  itemId: number;
  onUnauthorized: () => void;
}) {
  const router = useRouter();
  const [quotes, setQuotes] = useState<PtQuoteSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchItemPtQuotes(itemId, controller.signal)
      .then(setQuotes)
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setErr(describeError(error));
      });
    return () => controller.abort();
  }, [itemId, onUnauthorized]);

  async function newQuote() {
    setBusy(true);
    setErr(null);
    try {
      const q = await createPtQuote(itemId);
      router.push(ptQuoteHref(q.id));
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setErr(describeError(error));
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Private tour quotes"
      className="rounded-[16px] border border-white/10 bg-white/[.032] p-[18px]"
      data-pt-item-quotes
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-3">
        <h2 className="text-[15px] font-semibold">Private tour quotes</h2>
        <span className="text-white/60">Built in Quotation › Private Tour</span>
        <button
          type="button"
          className={cn(BLUE_BUTTON, "ml-auto")}
          disabled={busy || quotes === null}
          onClick={newQuote}
          data-pt-item-new
        >
          {busy ? "Creating…" : "+ New quote"}
        </button>
      </div>
      {err ? <p className="mb-2 font-semibold text-[#f87171]">{err}</p> : null}
      {quotes === null ? (
        err ? null : (
          <p className="text-white/60">Loading…</p>
        )
      ) : quotes.length ? (
        <ul className="flex flex-col gap-1.5">
          {quotes.map((q) => (
            <li
              key={q.id}
              className="flex flex-wrap gap-x-3"
              data-pt-item-quote={q.id}
            >
              <Link href={ptQuoteHref(q.id)} className={LINK}>
                {q.quote_no ?? "Draft"}
              </Link>
              <span>{q.client_name || "—"}</span>
              <span className="text-white/70">
                {tripDates(q.start_date, q.end_date)}
              </span>
              <span className="text-white/70">
                {q.status === "generated" ? "Quote sent" : "Draft"}
              </span>
              <span className="text-white/50">
                Updated {shortStamp(q.updated_at)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-white/60">
          No quote yet. Click + New quote to start one.
        </p>
      )}
    </section>
  );
}
