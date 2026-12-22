// 上传框「拖文件进来」的共用检查（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」）。
// 在页面里造 DataTransfer + DragEvent（dragenter / dragover / drop），模拟从桌面拖文件进来。
// 用法（各套 test 里）：
//   const { dropChecks } = require("./drop-helper");
//   await dropChecks({ evaluate, waitFor, check, sleep }, {
//     tag: "wl logo",                 // 检查名前缀
//     target: "[data-wl-logo]",       // 往哪个元素上拖（拖放区里面的任何元素）
//     good: { name: "a.png", type: "image/png" },
//     after: "!!document.querySelector('[data-wl-logo-picked]')",   // 放下后进了同一流程的证据
//     bad: { name: "a.pdf", type: "application/pdf" }, badText: "The logo must be a PNG or JPG file.",
//     single: true,                   // 单文件框：拖两个要出 "Drop one file at a time."
//     outside: true,                  // 顺便查框外放下被拦（同一页查一次就够）
//   });
// good/bad 的文件：{ name, type, text?（内容，默认 "x"）, size?（给了就造这么大的空内容） }

function fileJs(f) {
  const body = f.size ? `new Uint8Array(${Number(f.size)})` : JSON.stringify(f.text ?? "x");
  return `new File([${body}], ${JSON.stringify(f.name)}, { type: ${JSON.stringify(f.type || "")} })`;
}

/** 在页面里拖 files 到 target 上：只 dragenter + dragover（不放下），返回拖放区有没有高亮。 */
function dragOverJs(target, files) {
  return `
    const el = document.querySelector(${JSON.stringify(target)});
    if (!el) return "no target";
    const dt = new DataTransfer();
    ${files.map((f) => `dt.items.add(${fileJs(f)});`).join("\n")}
    for (const type of ["dragenter", "dragover"])
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 120));
    const zone = el.closest("[data-file-drop]");
    const lit = !!zone && zone.hasAttribute("data-dragging") && getComputedStyle(zone).outlineStyle === "dashed";
    el.dispatchEvent(new DragEvent("dragleave", { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 80));
    return lit && !zone.hasAttribute("data-dragging") ? "ok" : "lit=" + lit + " after-leave=" + (zone && zone.hasAttribute("data-dragging"));
  `;
}

/** 在页面里把 files 放到 target 上（dragenter → dragover → drop）。返回 drop 有没有被 preventDefault。 */
function dropJs(target, files) {
  return `
    const el = ${target === "body" ? "document.body" : `document.querySelector(${JSON.stringify(target)})`};
    if (!el) return "no target";
    const dt = new DataTransfer();
    ${files.map((f) => `dt.items.add(${fileJs(f)});`).join("\n")}
    for (const type of ["dragenter", "dragover"])
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
    el.dispatchEvent(drop);
    return drop.defaultPrevented ? "prevented" : "not prevented";
  `;
}

/** 框外：在 body 上 dragover / drop，都要被拦（drop 被 preventDefault，dropEffect = none），页面不离开。 */
function outsideJs() {
  return `
    const href = location.href;
    const dt = new DataTransfer();
    dt.items.add(${fileJs({ name: "stray.pdf", type: "application/pdf" })});
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });
    document.body.dispatchEvent(over);
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
    document.body.dispatchEvent(drop);
    await new Promise((r) => setTimeout(r, 150));
    return over.defaultPrevented && dt.dropEffect === "none" && drop.defaultPrevented && location.href === href
      ? "ok"
      : "over=" + over.defaultPrevented + " effect=" + dt.dropEffect + " drop=" + drop.defaultPrevented;
  `;
}

const ONE = "Drop one file at a time.";

async function dropChecks({ evaluate, waitFor, check, sleep }, o) {
  const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
  const hl = await evaluate(dragOverJs(o.target, [o.good]));
  check(`${o.tag} 拖放：文件拖到上面整行虚线高亮，离开就消失`, hl === "ok", hl);
  if (o.bad) {
    const r = await evaluate(dropJs(o.target, [o.bad]));
    check(
      `${o.tag} 拖放：类型不对出红字「${o.badText}」`,
      r === "prevented" && (await waitFor(has(o.badText), 5000)),
      r,
    );
  }
  if (o.single) {
    const r = await evaluate(dropJs(o.target, [o.good, o.good2 || { ...o.good, name: "second-" + o.good.name }]));
    check(`${o.tag} 拖放：单文件框一次拖两个出红字「${ONE}」`, r === "prevented" && (await waitFor(has(ONE), 5000)), r);
    if (o.beforeGood) await evaluate(o.beforeGood);
  }
  if (o.good && o.after) {
    const r = await evaluate(dropJs(o.target, [o.good]));
    const ok = r === "prevented" && (await waitFor(o.after, o.afterTimeout || 8000));
    check(`${o.tag} 拖放：放下后跟点选进同一流程${o.afterName ? `（${o.afterName}）` : ""}`, ok, r);
    if (o.single && ok)
      check(`${o.tag} 拖放：放对了以后「${ONE}」红字消失`, await waitFor(`!(${has(ONE)})`, 3000));
  }
  if (o.outside) {
    const r = await evaluate(outsideJs());
    check(`${o.tag} 拖放：框外放下被拦（不打开文件、不离开页面）`, r === "ok", r);
  }
  if (sleep) await sleep(50);
}

module.exports = { dropChecks, dropJs, dragOverJs, outsideJs };
