"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CenteredPage } from "@/components/ui/centered-page";
import { plex } from "@/components/ui/dark-page";
import { HowToUse } from "@/components/ui/how-to-use";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { createPtQuote, fetchPtQuotes } from "@/lib/pt-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { cn } from "@/lib/utils";
import type { PtQuoteSummary } from "@/types/pt";

import {
  BLUE_BUTTON,
  PLAIN_BUTTON,
  PT_LIBRARY,
  ptQuoteHref,
  shortStamp,
  tripDates,
} from "./config";

type View =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; quotes: PtQuoteSummary[] };

const HOW_TO = [
  "This page lists private tour quotes, drafts and sent ones, newest first. Click one to open it.",
  "Pick a layout at the bottom (6 Layout). It decides how the finished quote looks and where everything goes; your content fills it in. Preview PDF and Generate quote use it.",
  "New quote starts a draft and also adds a task to My Workspace. You can also start from My Workspace: new task, destination Private Tour.",
  "Library holds the itinerary days, attractions, hotels, vehicles and default texts that quotes are built from.",
];

/** Quotation › Private Tour：报价列表（preview ① Quotes list）。 */
export function PtQuoteList() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const redirectingRef = useRef(false);
  const info = usePhoneInfo();

  const toLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchPtQuotes(controller.signal)
      .then((quotes) => setView({ kind: "ready", quotes }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) toLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [reloadKey, toLogin]);

  async function newQuote() {
    setCreating(true);
    setCreateErr(null);
    try {
      const q = await createPtQuote();
      router.push(ptQuoteHref(q.id));
    } catch (error) {
      if (isStatus(error, 401)) toLogin();
      else setCreateErr(describeError(error));
      setCreating(false);
    }
  }

  return (
    <main className={cn(plex.className, "text-[14px] text-[#e6edf5]")}>
      <CenteredPage className="flex flex-col gap-3.5">
        <div className="text-[12.5px] text-white/55">
          Quotation › <b className="text-white">Private Tour</b>
        </div>
        <div className="max-sm:hidden">
          <HowToUse dark title="How to use" items={HOW_TO} />
        </div>
        <section
          aria-label="Private tour quotes"
          className="rounded-[16px] border border-white/10 bg-white/[.032] p-[18px]"
        >
          <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
            <h2 className="text-[15px] font-semibold">
              Private tour quotes{info.button}
            </h2>
            <span className={cn("text-[13px] text-white/62", info.hide)}>
              Newest first
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Link href={PT_LIBRARY} className={PLAIN_BUTTON} data-pt-library>
                Library
              </Link>
              <button
                type="button"
                className={BLUE_BUTTON}
                disabled={creating || view.kind !== "ready"}
                onClick={newQuote}
                data-pt-new
              >
                {creating ? "Creating…" : "+ New quote"}
              </button>
            </div>
          </div>
          {createErr ? (
            <p
              role="alert"
              className="mb-2 font-semibold text-[#f87171]"
              data-pt-create-err
            >
              {createErr}
            </p>
          ) : null}
          {view.kind === "loading" ? (
            <p className="text-white/60">Loading…</p>
          ) : view.kind === "forbidden" ? (
            <p className="text-white/60">
              You do not have access to quotations. Ask an admin to tick
              Quotation for you.
            </p>
          ) : view.kind === "error" ? (
            <div>
              <p className="text-[#f87171]">Could not load: {view.message}</p>
              <button
                type="button"
                className={cn(PLAIN_BUTTON, "mt-2")}
                onClick={() => setReloadKey((k) => k + 1)}
              >
                Retry
              </button>
            </div>
          ) : (
            <QuoteTable quotes={view.quotes} />
          )}
          <p className="mt-2 text-[12px] text-white/55">
            The same quotes also show in My Workspace as tasks (destination
            Private Tour).
          </p>
        </section>
        <div className="sm:hidden">
          <HowToUse dark title="How to use" items={HOW_TO} />
        </div>
      </CenteredPage>
    </main>
  );
}

function QuoteTable({ quotes }: { quotes: PtQuoteSummary[] }) {
  if (!quotes.length) {
    return (
      <p className="text-white/60" data-pt-empty>
        No quotes yet. Click + New quote to start one.
      </p>
    );
  }
  // 「(revised as 0014)」：哪张报价是从它 Revise 出来的。
  const revisedAs = new Map<number, PtQuoteSummary>();
  for (const q of quotes)
    if (q.revised_from != null) revisedAs.set(q.revised_from, q);
  const showGuests = quotes.some((q) => q.guests !== undefined);
  const th = "px-2 py-1.5 text-left text-[11.5px] font-semibold text-white/62";
  const td = "border-t border-white/[.07] px-2 py-[5px] text-[13px]";
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse" data-pt-quotes>
        <thead>
          <tr>
            <th className={th}>Quote</th>
            <th className={th}>Client</th>
            <th className={th}>Travel dates</th>
            {showGuests ? <th className={th}>Guests</th> : null}
            <th className={th}>Options</th>
            <th className={th}>Status</th>
            <th className={th}>Updated</th>
          </tr>
        </thead>
        <tbody>
          {quotes.map((q) => {
            const next = revisedAs.get(q.id);
            const nextNo = next ? (next.quote_no ?? "a new draft") : null;
            return (
              <tr key={q.id} data-pt-quote={q.id}>
                <td className={td}>
                  <Link
                    href={ptQuoteHref(q.id)}
                    className="text-[#7dd3fc] hover:text-white"
                  >
                    {q.quote_no ?? "Draft"}
                  </Link>
                  {nextNo ? (
                    <span className="text-white/55">
                      {" "}
                      (revised as {nextNo.replace(/^[A-Z]+-\d{4}-/, "")})
                    </span>
                  ) : null}
                </td>
                <td className={td}>{q.client_name || "—"}</td>
                <td className={td}>{tripDates(q.start_date, q.end_date)}</td>
                {showGuests ? <td className={td}>{q.guests ?? "—"}</td> : null}
                <td className={td}>
                  {q.option_codes
                    ? q.option_codes.join(" · ") || "—"
                    : q.options_n}
                </td>
                <td className={cn(td, "text-[12px] text-white/70")}>
                  {q.status === "generated" ? "Quote sent" : "Draft"}
                </td>
                <td className={cn(td, "text-white/55")}>
                  {shortStamp(q.updated_at)}
                  {q.created_by_name ? ` · ${q.created_by_name}` : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
