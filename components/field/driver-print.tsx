"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import { fieldError, fieldErrorCode } from "@/lib/field-api";
import { fetchDriverPrint } from "@/lib/field-driver-api";
import { buildChangePasswordRedirectUrl } from "@/lib/safe-redirect";

import { FieldNotice } from "./field-frame";

import "./driver.css";

type State =
  | { kind: "loading" }
  | { kind: "page"; html: string }
  | { kind: "none"; message: string; retry: boolean }
  | { kind: "expired" }
  | { kind: "closed" };

/**
 * 司机看的 Bus Manifest 打印定稿（旧 /driver/print）：staff 按 Send to driver 那一刻存下的打印页，原样放进来，
 * 这里只画顶上的返回栏和竖着拿时「Turn the iPad sideways」。只能看。
 */
export function DriverPrint({
  run,
  date,
}: {
  run: string | null;
  date: string | null;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [viewAnyway, setViewAnyway] = useState(false);
  const back = `/field/driver${date ? `?date=${encodeURIComponent(date)}` : ""}`;

  const load = useCallback(() => {
    let current = true;
    setState({ kind: "loading" });
    fetchDriverPrint(run, date).then(
      (r) => {
        if (!current) return;
        setState(
          r.html
            ? { kind: "page", html: r.html }
            : {
                kind: "none",
                message:
                  r.message || "The Bus Manifest has not been sent to you yet.",
                retry: false,
              },
        );
      },
      (e: unknown) => {
        if (!current) return;
        if (isStatus(e, 401)) setState({ kind: "expired" });
        else if (fieldErrorCode(e) === "page_closed")
          setState({ kind: "closed" });
        else if (fieldErrorCode(e) === "password_change")
          // 用密码登录、还没改初始密码：同旧页，先去改密码再回来。
          window.location.href = buildChangePasswordRedirectUrl(
            window.location.href,
          );
        else {
          setState({
            kind: "none",
            message: fieldError(e, "Could not load the Bus Manifest."),
            retry: !isStatus(e, 404),
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [run, date]);
  useEffect(() => load(), [load]);

  if (state.kind === "expired") {
    return (
      <FieldNotice
        state="expired"
        signInHref={`/auth/login?next=${encodeURIComponent(back)}`}
      />
    );
  }
  if (state.kind === "closed") return <FieldNotice state="closed" />;
  if (state.kind !== "page") {
    return (
      <div className="fld-notice">
        <div className="card drv-none">
          <div className="logo">NPE</div>
          <h1 role="status">
            {state.kind === "loading" ? "Loading…" : state.message}
          </h1>
          {state.kind === "none" && state.retry ? (
            <button type="button" onClick={() => load()}>
              Try again
            </button>
          ) : null}
          <a href={back}>‹ Back</a>
        </div>
      </div>
    );
  }
  return (
    <div className="drv-print">
      <div className="bar">
        <a href={back}>‹ Back</a>
      </div>
      {viewAnyway ? null : (
        <div className="turn" role="dialog" aria-label="Turn the iPad sideways">
          <div>Turn the iPad sideways</div>
          <button type="button" onClick={() => setViewAnyway(true)}>
            View anyway
          </button>
        </div>
      )}
      <Sheet html={state.html} />
    </div>
  );
}

/** 加在定稿最后：把纸的大小报给外面这一页（框是 sandbox，外面读不到里面）；框里不出滚动条，免得占掉宽度。 */
const REPORT_SIZE = `<style>html { overflow: hidden }</style><script>(function () {
  function report() {
    var d = document.documentElement;
    parent.postMessage({ sheet: [d.scrollWidth, d.scrollHeight] }, "*");
  }
  addEventListener("load", report);
  addEventListener("resize", report);
})()</script>`;

/**
 * 定稿是整页 HTML，放在 sandbox 的 iframe 里：它的样式和分页脚本照用，但拿不到 ops 的登录和页面。
 * 框撑到跟纸一样大，左右上下都由外面这一页来滚。
 */
function Sheet({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let width = 0;
    // 先压到 0 高再量：报回来的高度不会小于框本身。改了大小，里面的 resize 会再报一次。
    const reset = () => {
      width = document.documentElement.clientWidth;
      el.style.width = `${width}px`;
      el.style.height = "0px";
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== el.contentWindow) return;
      const size: unknown = e.data?.sheet;
      if (!Array.isArray(size) || !size.every(Number.isFinite)) return;
      const [w, h] = size as number[];
      // 纸是居中的：窄屏上左边会伸到框外面、滚不到 ⇒ 加宽到整张纸都在框里。每次只差一半，几次就到。
      if (w > width) {
        width = Math.min(w, 10000);
        el.style.width = `${width}px`;
      } else {
        el.style.height = `${h}px`;
      }
    };
    reset();
    window.addEventListener("message", onMessage);
    window.addEventListener("resize", reset);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("resize", reset);
    };
  }, [html]);

  return (
    <iframe
      ref={frame}
      title="Bus Manifest"
      sandbox="allow-scripts"
      srcDoc={html + REPORT_SIZE}
    />
  );
}
