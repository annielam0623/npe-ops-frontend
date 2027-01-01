// 把 task/field-guide 的真页面源码 + headless 用的 mock 打成一个能双击打开的 HTML。只读源码目录，不改它。
// 用法：node build.js <task/field-guide 的 worktree（要先 build 过，借它的 CSS）> <输出目录>
const fs = require("fs"), path = require("path"), cp = require("child_process");
const SRC = path.resolve(process.argv[2]), OUT = path.resolve(process.argv[3] || __dirname);
const ts = require(path.join(SRC, "node_modules/typescript"));
const git = (...a) => cp.execFileSync("git", ["-C", SRC, ...a]).toString().trim();
if (git("status", "--porcelain")) throw Error("source worktree is not clean");
const sha = git("rev-parse", "--short=8", "HEAD");
const mods = {}, resolveFile = (b) => [b, b + ".ts", b + ".tsx", b + "/index.ts", b + ".js"].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
const PROD = { react: "react/cjs/react.production.js", "react/jsx-runtime": "react/cjs/react-jsx-runtime.production.js", "react-dom": "react-dom/cjs/react-dom.production.js", "react-dom/client": "react-dom/cjs/react-dom-client.production.js", scheduler: "scheduler/cjs/scheduler.production.js" };
function find(req, from) {
  if (req.endsWith(".css")) return "css";
  if (req === "next/link") return "link";
  if (PROD[req]) return path.join(SRC, "node_modules", PROD[req]);
  if (req.startsWith("@/")) return resolveFile(path.join(SRC, req.slice(2)));
  if (req.startsWith(".")) return resolveFile(path.resolve(path.dirname(from), req));
  return cp.execFileSync("node", ["-p", `require.resolve(${JSON.stringify(req)})`], { cwd: SRC }).toString().trim();
}
function add(file) {
  const id = file.replace(SRC, "").replace(/\\/g, "/");
  if (mods[id]) return id;
  if (file === "css") { mods.css = ""; return id; }
  if (file === "link") { mods.link = 'exports.__esModule=true;exports.default=function(p){return require("R").createElement("a",p)}'.replace('"R"', JSON.stringify(add(find("react")))); return id; }
  let code = fs.readFileSync(file, "utf8").replace(/\r/g, "");
  mods[id] = "-";
  if (/\.tsx?$/.test(file)) code = ts.transpileModule(code, { fileName: file, compilerOptions: { module: "commonjs", target: "es2022", jsx: "react-jsx", esModuleInterop: true } }).outputText;
  mods[id] = code.replace(/\brequire\("([^"]+)"\)/g, (_, r) => { const f = find(r, file); if (!f) throw Error(r + " from " + file); return `require(${JSON.stringify(add(f))})`; });
  return id;
}
const E = { react: add(find("react")), dom: add(find("react-dom/client")), guide: add(path.join(SRC, "components/field/guide-view.tsx")), avail: add(path.join(SRC, "components/field/availability-view.tsx")) };
const mock = (n) => fs.readFileSync(path.join(SRC, "checks/headless", n), "utf8").replace(/\r/g, "").replace(/^const http = require\("http"\);$/m, "").replace("azhou@nationalparkexpress.com", "lunch@example.com");
const cssDir = path.join(SRC, ".next/static/css"), sheets = fs.readdirSync(cssDir).map((f) => fs.readFileSync(path.join(cssDir, f), "utf8"));
const pick = (s) => { const c = sheets.filter((x) => x.includes(s)); if (!c.length) throw Error("css " + s); return c; };
const css = [...new Set([...pick("--tw-"), ...pick(".gx-l1"), ...pick(".av-grid")])].join("\n");
const boot = `
(() => {
  // 日期固定在 mock 的今天，以后打开也一样。
  const RD = Date, off = RD.parse("2026-12-31T17:30:00Z") - RD.now();
  window.Date = class extends RD { constructor(...a) { a.length ? super(...a) : super(RD.now() + off); } static now() { return RD.now() + off; } };
  // 单文件里没有网址，离开提醒要用的历史记录放在内存里。
  const st = [{ s: null }]; let at = 0;
  const go = (n) => setTimeout(() => { if (at + n < 0 || at + n >= st.length) return; at += n; window.dispatchEvent(new PopStateEvent("popstate", { state: st[at].s })); });
  Object.defineProperty(window, "history", { value: { get state() { return st[at].s; }, get length() { return st.length; }, pushState(s) { st.length = at + 1; st.push({ s }); at++; }, replaceState(s) { st[at] = { s }; }, back: () => go(-1), forward: () => go(1), go } });
  const on = window.addEventListener.bind(window);
  window.addEventListener = (t, ...a) => t === "beforeunload" ? undefined : on(t, ...a);
  const servers = [];
  const http = { createServer: (h) => (servers.push(h), { listen() {} }) }, process = { env: {} };
  const Buffer = { concat: (c) => ({ length: c.join("").length, toString: () => c.join("") }) };
  (() => { ${mock("fg-mock.js")} })();
  (() => { ${mock("fa-mock.js")} })();
  const call = (i, method, url, raw, headers) => new Promise((done) => {
    let code = 200, type = "";
    const res = { writeHead(c, h) { code = c; type = h["Content-Type"]; }, end(b) { done(new Response(b, { status: code, headers: { "Content-Type": type } })); } };
    const req = { url, method, headers, on(e, f) { if (e === "data" && raw) f(raw); if (e === "end") setTimeout(f); return req; }, async *[Symbol.asyncIterator]() { if (raw) yield raw; } };
    servers[i](req, res);
  });
  window.__ctl = (i, b) => call(i, "POST", "/__ctl", JSON.stringify(b), {});
  window.fetch = (url, o = {}) => {
    const form = o.body instanceof FormData;
    const raw = form ? [...o.body].map(([k, v]) => 'name="' + k + '"\\r\\n\\r\\n' + (typeof v === "string" ? v : "file")).join("\\r\\n") : o.body || "";
    return call(String(url).startsWith("/my-availability/") ? 1 : 0, o.method || "GET", String(url), raw, form ? { "content-type": "multipart/form-data" } : {});
  };
})();`;
const main = `
const React = require(${JSON.stringify(E.react)}), { GuideView } = require(${JSON.stringify(E.guide)}), { AvailabilityView } = require(${JSON.stringify(E.avail)});
const root = require(${JSON.stringify(E.dom)}).createRoot(document.getElementById("root"));
let n = 0;
window.__go = (p) => { document.title = p; root.render(React.createElement(p === "avail" ? AvailabilityView : GuideView, { key: ++n, date: null })); scrollTo(0, 0); parent !== window && parent.postMessage({ page: p }, "*"); };
window.__open = async (p, guide = {}, avail = {}) => { await __ctl(0, { reset: true, ...guide }); await __ctl(1, { reset: true, ...avail }); __go(p); };
const say = (t) => { const d = document.createElement("div"); d.textContent = t; d.style.cssText = "position:fixed;left:16px;right:16px;bottom:20px;z-index:99;background:#fff;color:#111;border-radius:8px;padding:10px 14px;font:14px/1.5 sans-serif;box-shadow:0 4px 20px #000a"; document.body.append(d); setTimeout(() => d.remove(), 2600); };
addEventListener("click", (e) => { const a = e.target.closest && e.target.closest("a[href]"); if (!a || e.defaultPrevented) return; e.preventDefault(); const h = a.getAttribute("href");
  if (h === "/field/availability") __go("avail"); else if (h === "/guide") __go("guide"); else say(h.startsWith("tel:") ? "样稿：真页面这里会拨电话" : h.includes("wa.me") ? "样稿：真页面这里会打开 WhatsApp" : h.includes("maps") ? "样稿：真页面这里会打开地图" : "样稿：真页面这里会登出"); });
addEventListener("message", (e) => { if (e.data && e.data.open) __open(...e.data.open); });
parent !== window ? parent.postMessage({ ready: 1 }, "*") : 0;`;
const safe = (s) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const inner = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body class="min-h-screen antialiased"><div id="root"></div><script>${safe(boot)}</script><script>${safe(`const M={${Object.entries(mods).map(([k, v]) => `${JSON.stringify(k)}:function(module,exports,require){${v}\n}`).join(",")}},C={};function require(i){if(C[i])return C[i].exports;const m=C[i]={exports:{}};M[i](m,m.exports,require);return m.exports}\n(()=>{${main}})();`)}</script></body></html>`;
fs.writeFileSync(path.join(OUT, "app.html"), inner);
console.log(sha, Object.keys(mods).length, "modules", inner.length);
