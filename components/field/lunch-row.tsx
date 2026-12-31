"use client";

import { useEffect, useState } from "react";

import {
  addReceipt,
  confirmLunch,
  fieldError,
  type FieldRun,
  previewRestaurantMessage,
  type RestaurantMessage,
  sendRestaurantMessage,
} from "@/lib/field-api";
import { ApiError } from "@/types";

const MAX_RECEIPT = 10 * 1024 * 1024;

/** 出不出午餐这一排：有午餐单，或者排了能发 / 能打电话的餐馆。 */
export function hasLunchRow(run: FieldRun, sendable: boolean): boolean {
  return !!(
    run.lunch_check ||
    (run.restaurant?.can_send && sendable) ||
    run.restaurant?.has_phone
  );
}

/**
 * 午餐一排：Confirm lunch → Send message → Call → Add receipt（旧 guide_home.html .lunch-keys）。
 * ⚠️ Send message 先出预览，再按 Send 才真发给餐厅。
 */
export function LunchRow({
  base,
  run,
  sendable,
  locked,
  preview = false,
  onSaved,
}: {
  base: string;
  run: FieldRun;
  /** 当天或明天的链接才出 Send message。 */
  sendable: boolean;
  /** 明天的链接：照画、灰掉。 */
  locked: boolean;
  /** 办公室看的只读预览：连 Confirm / Call / Add receipt 也点不了。 */
  preview?: boolean;
  onSaved: () => void;
}) {
  const check = run.lunch_check ?? null;
  const restaurant = run.restaurant;
  const sendState = restaurant?.send?.state;
  const showSend = !!restaurant?.can_send && sendable;
  const showCall = !!restaurant?.has_phone;

  const [busy, setBusy] = useState<"confirm" | "receipt" | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [message, setMessage] = useState<RestaurantMessage | null>(null);
  const [sendBusy, setSendBusy] = useState<"preview" | "send" | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  /** 只有一个渠道发成功：键写 Sent，没成功的那个红字留着（重读名单后以后端为准）。 */
  const [partly, setPartly] = useState(false);

  useEffect(() => setPartly(false), [run]);

  async function check1(
    kind: "confirm" | "receipt",
    go: () => Promise<unknown>,
  ) {
    setCheckError(null);
    setBusy(kind);
    try {
      await go();
    } catch (e) {
      setCheckError(fieldError(e, "Could not save. Try again."));
      return;
    } finally {
      setBusy(null);
    }
    onSaved();
  }

  async function openPreview() {
    setSendError(null);
    setSendBusy("preview");
    try {
      setMessage(await previewRestaurantMessage(base, run.id));
    } catch (e) {
      setSendError(fieldError(e, "Could not load the message. Try again."));
    } finally {
      setSendBusy(null);
    }
  }

  async function send() {
    setSendBusy("send");
    try {
      const r = await sendRestaurantMessage(base, run.id);
      const failed = r.failed ?? [];
      if (r.ok) {
        setMessage(null);
        if (failed.length) {
          setPartly(true);
          setSendError(failed.join(" "));
        } else {
          setSendError(null);
          onSaved();
        }
      } else {
        setSendError(failed.join(" ") || "Not sent. Try again or call them.");
      }
    } catch (e) {
      const failed =
        e instanceof ApiError
          ? (e.body as { failed?: string[] } | null)?.failed
          : null;
      setSendError(
        failed?.length
          ? failed.join(" ")
          : fieldError(e, "Not sent. Try again or call them."),
      );
    } finally {
      setSendBusy(null);
    }
  }

  const checkOff = preview || !check?.can_confirm;
  const sendLabel = restaurant?.send?.label;
  const showMeta =
    (check &&
      (check.confirmed_label || check.no_show_changed || check.receipts)) ||
    sendLabel ||
    sendState === "update";

  return (
    <div className={check ? "lunch-keys lc" : "lunch-keys"}>
      <div className="rest-btns lunch-row">
        {check ? (
          <button
            type="button"
            className="bt-confirm"
            disabled={checkOff || busy === "confirm"}
            onClick={() =>
              void check1("confirm", () => confirmLunch(base, run.id))
            }
          >
            Confirm lunch
          </button>
        ) : null}
        {showSend ? (
          <button
            type="button"
            className="bt-send"
            disabled={
              locked ||
              partly ||
              sendState === "sent" ||
              sendBusy !== null ||
              message !== null
            }
            onClick={() => void openPreview()}
          >
            {partly || sendState === "sent"
              ? "Sent"
              : sendState === "update"
                ? "Send update"
                : "Send message"}
          </button>
        ) : null}
        {showCall && preview ? (
          <span className="b-call" aria-disabled="true">
            Call
          </span>
        ) : showCall ? (
          <a className="b-call" href={`tel:${restaurant.phone}`}>
            Call
          </a>
        ) : null}
        {check ? (
          <label className={checkOff ? "bt-receipt off" : "bt-receipt"}>
            Add receipt
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              disabled={checkOff || busy === "receipt"}
              onChange={(e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (!file) return;
                if (file.size > MAX_RECEIPT) {
                  setCheckError(
                    "The photo is bigger than 10 MB. Pick a smaller one.",
                  );
                  return;
                }
                void check1("receipt", () => addReceipt(base, run.id, file));
              }}
            />
          </label>
        ) : null}
      </div>
      {showMeta ? (
        <div className="lc-meta">
          {check?.confirmed_label ? (
            <span className="sent">{check.confirmed_label}</span>
          ) : null}
          {check?.no_show_changed ? (
            <span className="lc-ns">
              No show changed after confirm — confirm again
            </span>
          ) : null}
          {check?.receipts ? (
            <span className="rc-n">
              {check.receipts} receipt{check.receipts === 1 ? "" : "s"}
            </span>
          ) : null}
          {sendLabel ? <span className="sent">{sendLabel}</span> : null}
          {sendState === "update" ? (
            <span className="stale">Changed after it was sent</span>
          ) : null}
        </div>
      ) : null}
      {message ? (
        <div className="rest-preview">
          <div className="msg">
            <span className="via">
              {`To ${message.restaurant} · ${[
                message.to.sms ? `Text ${message.to.sms}` : "",
                message.to.email ? `Email ${message.to.email}` : "",
              ]
                .filter(Boolean)
                .join(" · ")}`}
            </span>
            {message.text}
          </div>
          <div className="ed-btns">
            <button
              type="button"
              className="cancel"
              onClick={() => setMessage(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="save"
              disabled={sendBusy === "send"}
              onClick={() => void send()}
            >
              Send
            </button>
          </div>
        </div>
      ) : null}
      {sendError ? (
        <div className="rest-err" role="alert">
          {sendError}
        </div>
      ) : null}
      {checkError ? (
        <div className="rest-err lc-err" role="alert">
          {checkError}
        </div>
      ) : null}
    </div>
  );
}
