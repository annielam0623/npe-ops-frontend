import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import "./field.css";

/** 外勤手机页的外框（旧 field/base.html）：NPE + 角色、Sign out。没有后台的侧栏和顶栏。 */
export function FieldFrame({
  roleLabel,
  preview = false,
  live = false,
  children,
}: {
  roleLabel: string;
  /** 办公室看的只读预览：NPE 点回 Dashboard。 */
  preview?: boolean;
  /** 预览看的是今天：灰掉的 Boarded / No show / Call 用手机上的颜色。 */
  live?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("fld", live && "live")}>
      <div className="topbar">
        <div className="brand">
          {preview ? (
            <Link className="logo" href="/dashboard" title="Back to Dashboard">
              NPE
            </Link>
          ) : (
            <span className="logo">NPE</span>
          )}
          <span className="tag">{roleLabel}</span>
        </div>
        {/* 后端的登出页，不是 ops 的路由。 */}
        <a className="signout" href="/auth/logout">
          Sign out
        </a>
      </div>
      <main>{children}</main>
    </div>
  );
}

/** 链接过期 / 页面没开放（旧 field/link_expired.html）。 */
export function FieldNotice({
  state,
  signInHref,
}: {
  state: "closed" | "expired";
  signInHref?: string;
}) {
  return (
    <div className="fld-notice" data-field-notice={state}>
      <div className="card">
        <div className="logo">NPE</div>
        {state === "closed" ? (
          <>
            <h1>This page isn&apos;t open yet</h1>
            <p>Please contact the office.</p>
          </>
        ) : (
          <>
            <h1>This link has expired</h1>
            <p>
              Links work for 12 hours. Ask the office to text you a new one.
            </p>
            <p>
              Have a password?{" "}
              <a href={signInHref} style={{ color: "#7ab3e0" }}>
                Sign in
              </a>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
