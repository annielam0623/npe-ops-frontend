"use client";

import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";

/*
 * 上传框「拖文件进来」共用件（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」，
 * preview https://claude.ai/artifact/3kRgZiRQtqZdnyVUexsj7b 题 1 选 A）。
 *
 * 用法：把现在的上传那一行（按钮 / 原生文件框 / 虚线框）包进 <FileDropZone>，onFiles 给点选用的同一个函数。
 *   - 按钮、版面不变；文件拖到这一行上方时整行出虚线框（白卡片 #0f172a，深色页 #7dd3fc，照 New bug / PT Hotel fill 的拖放框）。
 *   - 放下的文件交给 onFiles，跟点选走同一个检查、同一个后续（暂存还是马上读，照这处现在的做法）。
 *   - 单文件框（multiple 没开）一次拖两个以上：不替人挑，红字 "Drop one file at a time."。
 *   - 给了 accept：放下前先按它查类型（浏览器的 accept 只管点选弹窗、不管拖放），不对就红字
 *     "This box takes … files only."。这处点选本来就自己查类型的（红字有原话），不给 accept，交给 onFiles 原样出它的红字。
 *   - 红字默认显示在这一行下面；给了 onReject 就交给页面现有的红字位置。
 *   - disabled 时不收（放下也什么都不发生）。
 *   - 框外放下：浏览器默认会打开这个文件、离开页面（没存的改动就丢了），页面上有拖放框时一律拦掉。
 *   - 手机上没有拖放，样子不变。
 */

const ONE_AT_A_TIME = "Drop one file at a time.";

function hasFiles(e: { dataTransfer: DataTransfer | null }): boolean {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
}

/** accept 里的一项对不对得上这个文件（".csv" 按扩展名，"image/*" / "image/png" 按类型）。 */
function matchesAccept(file: File, accept: string): boolean {
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return accept
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((a) => {
      if (a.startsWith(".")) return name.endsWith(a);
      if (a.endsWith("/*")) return type.startsWith(a.slice(0, -1));
      return type === a;
    });
}

/** ".csv,.xlsx" → ".csv or .xlsx"；只取扩展名那几项。 */
function acceptLabel(accept: string): string {
  const exts = accept
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("."));
  if (!exts.length) return "these";
  if (exts.length === 1) return exts[0];
  return `${exts.slice(0, -1).join(", ")} or ${exts[exts.length - 1]}`;
}

/** 把文件放进文件框、触发 change：跟用户在弹窗里选了这些文件一样走 onChange。 */
export function feedFileInput(input: HTMLInputElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

// 框外放下拦掉：有拖放框挂着时，在 window 上兜底（框自己和别的已有拖放区先 preventDefault，这里就不碰）。
let guardCount = 0;
function onWindowDragOver(e: globalThis.DragEvent) {
  if (!hasFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
}
function onWindowDrop(e: globalThis.DragEvent) {
  if (!hasFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
}
function useOutsideDropGuard() {
  useEffect(() => {
    if (guardCount++ === 0) {
      window.addEventListener("dragover", onWindowDragOver);
      window.addEventListener("drop", onWindowDrop);
    }
    return () => {
      if (--guardCount === 0) {
        window.removeEventListener("dragover", onWindowDragOver);
        window.removeEventListener("drop", onWindowDrop);
      }
    };
  }, []);
}

export function FileDropZone({
  onFiles,
  multiple = false,
  accept,
  disabled = false,
  dark = false,
  inset = false,
  onReject,
  className,
  errorClassName,
  children,
}: {
  /**
   * 跟点选用的同一个函数；单文件框只会拿到 1 个。
   * 不给：把文件放进这一行里的 <input type="file"> 并触发它的 change，等于点选选了这个文件
   * （原生文件框也跟着显示文件名）。
   */
  onFiles?: (files: File[]) => void;
  multiple?: boolean;
  /** 只在这处点选本身不查类型时给（照 <input accept>）。 */
  accept?: string;
  disabled?: boolean;
  /** 深色页面（不跟 night 走、本来就是深底的页面）用浅蓝虚线。 */
  dark?: boolean;
  /** 整宽的一行（卡片页头、弹窗里一整行）：虚线画在里面，不被卡片边裁掉。 */
  inset?: boolean;
  /** 红字交给页面现有的位置；不给就显示在这一行下面。 */
  onReject?: (message: string) => void;
  className?: string;
  errorClassName?: string;
  children: ReactNode;
}) {
  useOutsideDropGuard();
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const depth = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  function reject(message: string) {
    if (onReject) onReject(message);
    else setError(message);
  }

  function onDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current += 1;
    if (!disabled) setOver(true);
  }
  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = disabled ? "none" : "copy";
  }
  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth.current = 0;
    setOver(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    if (!multiple && files.length > 1) return reject(ONE_AT_A_TIME);
    if (accept) {
      const bad = files.find((f) => !matchesAccept(f, accept));
      if (bad)
        return reject(`This box takes ${acceptLabel(accept)} files only.`);
    }
    setError(null);
    if (onFiles) onFiles(files);
    else {
      const input =
        box.current?.querySelector<HTMLInputElement>('input[type="file"]');
      if (input) feedFileInput(input, files);
    }
  }

  return (
    <div
      ref={box}
      data-file-drop
      data-dragging={over ? "" : undefined}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // 点选换了文件就把拖放的红字清掉（input 的 change 冒泡上来）。
      onChange={() => setError(null)}
      className={cn(
        "outline-2 outline-transparent transition-[outline-color] duration-150",
        inset ? "outline-offset-[-3px]" : "rounded-[8px] outline-offset-2",
        over &&
          (dark
            ? "outline-[#7dd3fc] outline-dashed"
            : "outline-[#0f172a] outline-dashed night:outline-[#7dd3fc]"),
        className,
      )}
    >
      {children}
      {error ? (
        <p
          role="alert"
          data-file-drop-error
          className={cn(
            "mt-1.5 basis-full text-[12px]",
            dark ? "text-[#f87171]" : "text-[#dc2626] night:text-red-300",
            errorClassName,
          )}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
