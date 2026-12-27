// Phone layout for assignments and screening (pilot, flag mobile_work).
//
// Active only when the flag is on and the window is at most 860px wide: <html> then carries data-mw and every rule below is scoped to it,
// so computers, tablets and the flag-off page are untouched. It adds no route and sends nothing: every button calls what the page already has.
//
// - Header on one line; the main tabs sit at the bottom of the screen, everything else stays in the side menu.
// - My Queue, My Desk and All Assignments show the list first; summaries follow it, filters and batch actions open on request.
// - The review window fills the screen, with Read and Review at the bottom.
// - One-by-one screening fills the screen; Decide opens the decision as a sheet over the text.
//
// Sent to the browser as source text: it must not use anything from this module's scope.
export function mobileClient() {
  "use strict";
  const root = document.documentElement, phone = window.matchMedia("(max-width:860px)"), byId = id => document.getElementById(id);
  const flag = () => { try { return flagOnC("mobile_work"); } catch (_) { return false; } };
  const isOn = () => root.hasAttribute("data-mw");
  const toggle = (attr, on) => { if (on) root.setAttribute(attr, ""); else root.removeAttribute(attr); };
  const make = (tag, attrs, html) => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (html) e.innerHTML = html; return e; };
  const svg = d => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  const ICON = { "My Queue":svg('<path d="M4 6h16M4 12h16M4 18h10"/>'), "My Desk":svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 10v10"/>'),
    "All Assignments":svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'), Screened:svg('<path d="M4 12l5 5L20 6"/>'), menu:svg('<path d="M4 7h16M4 12h16M4 17h16"/>'), search:svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>') };
  ICON.jump = svg('<path d="M9 6l6 6-6 6"/>'); ICON.repo = svg('<path d="M4 7l8-4 8 4-8 4z"/><path d="M4 12l8 4 8-4M4 17l8 4 8-4"/>'); ICON.theme = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>');
  const SHORT = { "My Queue":"Queue", "My Desk":"Desk", "All Assignments":"Assignments", Screened:"Screened" };

  function goTo(t) { tab = t; render(); window.scrollTo(0, 0); }
  function openMenu() { const b = byId("sidetoggle"); if (b) b.click(); const first = document.querySelector("#nav .navbtn[aria-current]") || document.querySelector("#nav .navbtn"); if (first) first.focus(); }

  // ---------------------------------------------------------------- header, side menu and bottom tabs
  function chrome() {
    const top = document.querySelector(".top"), bell = byId("bell"), aside = document.querySelector("aside");
    if (top && bell && !byId("mwsearch")) {
      const s = make("button", { type:"button", id:"mwsearch", class:"btn outline icon-btn", "aria-label":"Search everything", "aria-expanded":"false", "aria-controls":"gsearch" }, ICON.search);
      s.onclick = () => { const on = !root.hasAttribute("data-mwsearch"); toggle("data-mwsearch", on); s.setAttribute("aria-expanded", String(on)); if (on) byId("gsearch").focus(); };
      bell.insertAdjacentElement("beforebegin", s);
    }
    if (aside && !byId("mwmore")) {
      // 5.0: a quiet row of tools under the menu (theme, Repository, Jump to), styled for the dark drawer instead of large white buttons.
      const box = make("div", { id:"mwmore", role:"group", "aria-label":"Tools" });
      for (const [id, label, icon] of [["cmdkbtn", "Jump to", ICON.jump], ["ls3repobtn", "Repository", ICON.repo], ["theme", "Light or dark", ICON.theme]]) { if (!byId(id)) continue;
        const b = make("button", { type:"button", class:"mwtool" }, icon + "<span>" + label + "</span>");
        b.onclick = () => { if (id !== "theme") byId("navscrim").click(); byId(id).click(); }; box.appendChild(b); }
      const spacer = aside.querySelector(".spacer"); aside.insertBefore(box, spacer || null);
    }
    if (aside) drawer(aside);
    let nav = byId("mwnav"); if (!nav) { nav = make("nav", { id:"mwnav", "aria-label":"Main tabs" }); document.body.appendChild(nav);
      nav.addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.mwpip) window.pipToggle(); else if (b.dataset.mwtab) goTo(b.dataset.mwtab); else openMenu(); }); }
    const tabs = ["My Queue", "My Desk", curTabs.includes("All Assignments") ? "All Assignments" : "Screened"].filter(t => curTabs.includes(t));
    const mine = myOpenCount();
    const pip = flagOnC("assistant") && window.pipMark ? '<button type="button" data-mwpip="1">' + window.pipMark(26) + "<span>Pip</span></button>" : "";
    nav.innerHTML = tabs.map((t, i) => (i === 2 ? pip : "") + '<button type="button" data-mwtab="' + t + '"' + (t === tab ? ' aria-current="page"' : "") + ">" + ICON[t] + "<span>" + SHORT[t] + "</span>" + (t === "My Queue" && mine ? '<b aria-label="' + mine + ' to screen">' + (mine > 99 ? "99+" : mine) + "</b>" : "") + "</button>").join("") + (tabs.length < 3 ? pip : "") +
      '<button type="button"' + (tabs.includes(tab) ? "" : ' aria-current="page"') + ">" + ICON.menu + "<span>Menu</span></button>";
  }

  // ---------------------------------------------------------------- the side menu (5.0)
  // Every tab stays in the menu, in its group. A group heading folds its tabs away; the group of the open tab is always shown.
  // "Find a tab" narrows the list as you type. The choice of folded groups is kept in this browser only.
  const FOLD_KEY = "ls-mwfold";
  const folded = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || "[]")); } catch (_) { return new Set(); } };
  function drawer(aside) {
    const nav = byId("nav"); if (!nav) return;
    let find = byId("mwfind");
    if (!find) { find = make("input", { id:"mwfind", type:"search", placeholder:"Find a tab", "aria-label":"Find a tab", autocomplete:"off" }); nav.insertAdjacentElement("beforebegin", find); find.addEventListener("input", () => drawer(aside)); }
    const q = find.value.trim().toLowerCase(), shut = folded();
    let label = null, group = [];
    const close = () => { if (!label) return; const name = label.dataset.g, cur = group.some(b => b.hasAttribute("aria-current")), hit = group.filter(b => !q || b.textContent.toLowerCase().includes(q));
      const open = q ? hit.length > 0 : cur || !shut.has(name);
      label.hidden = q ? !hit.length : false; label.setAttribute("aria-expanded", String(open)); label.classList.toggle("mwshut", !open);
      for (const b of group) b.hidden = q ? !hit.includes(b) : !open; };
    for (const el of [...nav.children]) {
      if (el.classList.contains("navlabel")) { close(); label = el; group = [];
        if (!el.dataset.g) { el.dataset.g = el.textContent.trim(); el.setAttribute("role", "button"); el.setAttribute("tabindex", "0");
          const flip = () => { const s = folded(), n = el.dataset.g; if (s.has(n)) s.delete(n); else s.add(n); try { localStorage.setItem(FOLD_KEY, JSON.stringify([...s])); } catch (_) { /* private mode */ } drawer(aside); };
          el.onclick = flip; el.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } }; }
      } else if (el.classList.contains("navbtn")) group.push(el);
    }
    close();
    const out = aside.querySelector('form[action="/logout"]'); if (out) out.classList.add("mwout");
  }

  // ---------------------------------------------------------------- the list first
  const FILTERS = ["status", "route", "tto", "combo", "timing", "label", "oa", "ft", "country", "source", "client", "portfolio", "molecule", "assignee", "due"];
  function arrange() {
    const c = byId("content"); if (!c) return;
    // Summaries go after the list; what they show does not change.
    const last = [...c.children].filter(e => e.matches(".qclin,.qsum,.ldash,#p2fastq"));
    if (["My Queue", "All Assignments"].includes(tab)) for (const e of last) c.appendChild(e);
    if (tab === "My Queue" && !byId("mwstart")) {
      const n = fcItems().length;
      if (n) { const b = make("button", { type:"button", id:"mwstart", class:"btn" }); b.textContent = "Start screening · " + n; b.onclick = () => fcOpen(); const cov = c.querySelector(".covcard"); if (cov) cov.appendChild(b); else c.prepend(b); }
    }
    if (tab === "My Desk") { const h = c.querySelector("h3.cg-title"), dash = byId("deskdash"); if (h && dash && h.nextElementSibling) { const mols = h.nextElementSibling.matches("[data-molscope]") ? h.nextElementSibling : null, list = (mols || h).nextElementSibling; dash.before(h); if (mols) h.after(mols); if (list) (mols || h).after(list); } }
    const chips = c.querySelector(".qchips");
    if (chips && !byId("mwfilter")) {
      const n = FILTERS.filter(k => filt[k]).length, open = root.hasAttribute("data-mwfilters");
      const b = make("button", { type:"button", id:"mwfilter", class:"qchip" + (n ? " on" : ""), "aria-expanded":String(open) }); b.textContent = "Filters" + (n ? " · " + n : "");
      b.onclick = () => { const on = !root.hasAttribute("data-mwfilters"); toggle("data-mwfilters", on); b.setAttribute("aria-expanded", String(on)); };
      chips.prepend(b);
    }
  }
  // My Queue loads its list separately: batch actions and their tick boxes appear only after Select.
  function arrangeQueue() {
    const box = byId("mqbox"), bulk = box && box.querySelector(".scbulk"), bar = box && box.querySelector(".fbar"); if (!bulk || !bar || byId("mwselect")) return;
    const on = root.hasAttribute("data-mwselect"), b = make("button", { type:"button", id:"mwselect", class:"fchip" + (on ? " on" : ""), "aria-pressed":String(on) }); b.textContent = on ? "Done selecting" : "Select several";
    b.onclick = () => { const x = !root.hasAttribute("data-mwselect"); toggle("data-mwselect", x); if (!x) { mqSel.clear(); } loadMyQueue(); };
    bar.appendChild(b);
  }

  // ---------------------------------------------------------------- one-by-one screening
  let drawn = "";
  function sheet(on) {
    const d = byId("fcdlg"); if (!d) return; d.classList.toggle("mw-sheet", on);
    const b = byId("mwdecide"); if (b) { b.textContent = on ? "Back to the text" : "Decide"; b.setAttribute("aria-expanded", String(on)); }
    if (on) { const f = d.querySelector(".fcside"); if (f) { f.tabIndex = -1; f.focus({ preventScroll:true }); } }
  }
  function arrangeFocus() {
    const d = byId("fcdlg"); if (!d) return; const a = fcState.list[fcState.i], old = byId("mwbar"); if (old) old.remove();
    if (!d.dataset.mw) { d.dataset.mw = "1"; d.addEventListener("cancel", e => { if (isOn() && d.classList.contains("mw-sheet")) { e.preventDefault(); sheet(false); } }); d.addEventListener("close", () => { drawn = ""; d.classList.remove("mw-sheet"); }); }
    if (!a) { d.classList.remove("mw-sheet"); return; }
    const side = d.querySelector(".fcside"); if (side) side.id = "mwside";
    const bar = make("div", { id:"mwbar" }, '<button type="button" class="btn outline" data-fcmove="-1" aria-label="Previous article"' + (fcState.i ? "" : " disabled") + '>&larr;</button><button type="button" class="btn" id="mwdecide" aria-controls="mwside" aria-expanded="false">Decide</button><button type="button" class="btn outline" data-fcmove="1" aria-label="Next article"' + (fcState.i < fcState.list.length - 1 ? "" : " disabled") + ">&rarr;</button>");
    d.appendChild(bar); byId("mwdecide").onclick = () => sheet(!d.classList.contains("mw-sheet"));
    if (drawn !== a.id) { drawn = a.id; d.scrollTop = 0; d.classList.remove("mw-sheet"); }
    else if (d.classList.contains("mw-sheet")) { const b = byId("mwdecide"); b.textContent = "Back to the text"; b.setAttribute("aria-expanded", "true"); }
  }

  // ---------------------------------------------------------------- hooks
  function apply() { const on = flag() && phone.matches, was = isOn(); toggle("data-mw", on); if (!on && was) for (const a of ["data-mwsearch", "data-mwfilters", "data-mwselect"]) root.removeAttribute(a); return on; }
  const wrap = (name, after) => { const base = window[name]; if (typeof base !== "function") return; window[name] = function () {
    const r = base.apply(this, arguments), run = () => { if (!isOn()) return; try { after(); } catch (e) { console.warn("Phone layout:", e); } };
    if (r && typeof r.then === "function") return r.then(v => { run(); return v; }); run(); return r; }; };
  const baseRender = window.render;
  window.render = function () { apply(); const r = baseRender.apply(this, arguments); if (isOn()) try { chrome(); arrange(); } catch (e) { console.warn("Phone layout:", e); } return r; };
  wrap("loadMyQueue", arrangeQueue); wrap("fcDraw", arrangeFocus);
  phone.addEventListener("change", () => { try { if (data) { render(); if (fcState.open) fcDraw(); } } catch (_) { /* the page has no data yet */ } });
}

const M = "html[data-mw] ";
export const MOBILE_SCRIPT = "(" + mobileClient.toString() + ")();";
export const MOBILE_CSS = [
  "#mwnav,#mwmore,#mwfind,#mwsearch,#mwstart,#mwfilter,#mwselect,#mwbar{display:none}",
  // header
  M + ".top{flex-wrap:nowrap!important;gap:8px!important;padding:8px 12px!important}",
  M + ".top .workspace-heading{flex:1 1 auto!important;min-width:0}",
  M + "#workspace-group," + M + "#tabstrip," + M + "#sidetoggle," + M + ".top #theme," + M + ".top form," + M + "#cmdkbtn," + M + "#ls3repobtn," + M + ".hdrclock," + M + ".livepull{display:none!important}",
  M + ".top h1{font-size:19px!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  M + "#mwsearch{display:inline-flex;align-items:center;justify-content:center}",
  M + ".top #gsearch{display:none}",
  "html[data-mw][data-mwsearch] .top{flex-wrap:wrap!important}",
  "html[data-mw][data-mwsearch] .top #gsearch{display:block}",
  // side menu
  // 5.0: the drawer scrolls as one page, so every group is reachable; tools are a quiet row; Sign out is a plain link-style row.
  M + ".shell>aside{overflow-y:auto!important;-webkit-overflow-scrolling:touch;padding-bottom:calc(16px + env(safe-area-inset-bottom,0))!important}",
  M + ".shell>aside nav{overflow:visible!important;flex:none!important;max-height:none!important}",
  M + ".shell>aside .spacer{flex:1 0 8px}",
  M + "#mwfind{display:block;width:100%;margin:6px 0 10px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);color:inherit;font:inherit}",
  M + "#mwfind::placeholder{color:rgba(255,255,255,.6)}",
  M + ".shell>aside .navlabel[role=button]{display:flex;align-items:center;justify-content:space-between;min-height:40px;margin-top:6px;cursor:pointer;user-select:none}",
  M + ".shell>aside .navlabel[role=button]::after{content:'';width:8px;height:8px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin-right:6px;opacity:.7}",
  M + ".shell>aside .navlabel.mwshut::after{transform:rotate(-45deg)}",
  M + ".shell>aside .navbtn{min-height:44px}",
  M + ".shell>aside nav [hidden]{display:none!important}",
  M + "#mwmore{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:14px 0 6px;padding-top:12px;border-top:1px solid rgba(255,255,255,.14)}",
  M + "#mwmore .mwtool{display:grid;justify-items:center;gap:4px;min-height:58px;padding:8px 4px;border:1px solid rgba(255,255,255,.16);border-radius:10px;background:rgba(255,255,255,.05);color:inherit;font:600 12px/1.2 inherit;font-family:inherit;cursor:pointer}",
  M + "#mwmore .mwtool:active{background:rgba(255,255,255,.14)}",
  M + ".shell>aside form.mwout{margin:4px 0 8px!important}",
  M + ".shell>aside form.mwout .btn{width:100%;min-height:44px;background:none!important;border:0!important;color:inherit!important;opacity:.85;justify-content:flex-start;padding-left:10px;text-decoration:underline;text-underline-offset:3px}",
  // bottom tabs
  M + "#mwnav{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;position:fixed;left:0;right:0;bottom:0;z-index:50;background:var(--card);border-top:1px solid var(--border);padding-bottom:env(safe-area-inset-bottom,0)}",
  M + "#mwnav button{position:relative;display:grid;justify-items:center;align-content:center;gap:2px;min-height:56px;border:0;background:none;color:var(--muted);font:600 12px/1.2 inherit;font-family:inherit;cursor:pointer}",
  M + "#mwnav button[aria-current]{color:var(--brand)}" + M + "#mwnav button[aria-current]::before{content:'';position:absolute;top:0;left:22%;right:22%;height:3px;border-radius:0 0 3px 3px;background:var(--brand)}",
  M + "#mwnav b{position:absolute;top:6px;left:calc(50% + 6px);min-width:18px;padding:1px 5px;border-radius:999px;background:var(--red);color:#fff;font-size:11px;line-height:16px}",
  "html[data-mw][data-theme=dark] #mwnav b{color:#1b0a08}",
  M + ".shell.navopen~#mwnav," + M + "body:has(input:not([type=checkbox]):not([type=radio]):focus,textarea:focus) #mwnav{display:none}",
  M + "main{padding:12px 12px 24px!important}" + M + "body{padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}",
  M + "#pagetools{bottom:calc(72px + env(safe-area-inset-bottom,0px))}" + M + ".p4-stale{bottom:calc(70px + env(safe-area-inset-bottom,0px))}" + M + "#toast{bottom:calc(76px + env(safe-area-inset-bottom,0px))}",
  // touch sizes; 16px text in fields so the phone does not zoom in on focus
  M + ":is(main,#dialog,#fcdlg) :is(.btn,.btn.sm,.fchip,.qchip,.segb,select,summary,input:not([type=checkbox]):not([type=radio]):not([type=hidden])){min-height:44px}",
  M + ":is(main,#dialog,#fcdlg) :is(input:not([type=checkbox]):not([type=radio]),select,textarea){font-size:16px}",
  M + ":is(main,#dialog,#fcdlg) :is(.btn,.btn.sm){display:inline-flex;align-items:center;justify-content:center}",
  M + ":is(main,#dialog,#fcdlg) :is(.btn,.btn.sm)[hidden]{display:none}",
  M + "main input[type=checkbox]{width:22px;height:22px}",
  // My Queue
  M + ".covcard{padding:12px 14px;margin-bottom:12px}" + M + ".covcard .chips{display:none}" + M + ".covcard .cov-n{font-size:22px}" + M + ".covcard .bar{margin:8px 0 0}",
  M + "#mwstart{display:flex;width:100%;min-height:48px;margin-top:12px;font-size:16px}",
  M + ".steptiles{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}" + M + ".steptile{display:grid;justify-items:start;gap:2px;padding:10px 12px;min-height:60px}" + M + ".steptile .st-n," + M + ".steptile .st-t .sub{display:none}" + M + ".steptile .st-t b{font-size:13px;line-height:1.2}" + M + ".steptile .st-c{order:-1;font-size:20px;line-height:1.1;margin:0;padding:0;min-width:0;text-align:left}",
  M + ".steptiles:has(>:only-child){grid-template-columns:1fr}",
  M + ".mqtabs{margin:0 0 10px}" + M + ".mqtabs .seg{display:grid;grid-template-columns:auto 1fr;width:100%}" + M + ".mqtabs .segb{justify-content:center}",
  M + "#mqbox .filters.slim{display:grid;grid-template-columns:3fr 2fr;gap:8px;align-items:end;padding:0 0 8px!important}" + M + "#mqbox .filters.slim>*{min-width:0;width:100%;margin:0}" + M + "#mqbox .filters.slim .sub{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}" + M + "#mqbox .filters.slim select{width:100%;min-width:0;margin:0}",
  M + "#mqbox .fbar{margin:0 0 8px!important}" + M + "#mqbox>p.sub{display:none}",
  M + "#mwselect{display:inline-flex;align-items:center}",
  "html[data-mw]:not([data-mwselect]) #mqbox :is(.scbulk,.mqpick){display:none}",
  M + ".scbulk{display:grid;gap:8px;padding:12px;margin:0 0 10px;border:1px solid var(--border);border-radius:var(--radius,8px);background:var(--card)}" + M + ".scbulk .mqsep{display:none}" + M + ".scbulk :is(select,input:not([type=checkbox]),.btn){width:100%;max-width:none;margin:0}",
  M + ".mqnear{border-width:0;background:none;box-shadow:none;padding:0;overflow:visible}" + M + "#mqbox section>.body{padding:0}" + M + "#mqbox section{border:0;background:none;box-shadow:none;overflow:visible}",
  M + ".acard.mq{display:grid!important;grid-template-columns:minmax(0,1fr);gap:8px;padding:12px 14px}" + "html[data-mw][data-mwselect] .acard.mq.haspick{grid-template-columns:32px minmax(0,1fr)}" + "html[data-mw][data-mwselect] .acard.mq.haspick .ac-side{grid-column:2}",
  M + ".acard.mq .ac-title{font-size:16px;line-height:1.35;-webkit-line-clamp:3}" + M + ".acard.mq .irdarrow," + M + ".acard.mq .irdpill," + M + ".acard.mq .agechip{display:none}",
  M + ".acard .ac-side{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:flex-start;gap:8px;width:100%;margin:0;text-align:left}" + M + ".acard .ac-side>.btn:last-child{margin-left:auto;min-width:96px}",
  // All Assignments and the full list
  // 5.0: on a phone the More filters panel opens in the page, under the filters, instead of floating over the pager and the list.
  M + ".qwrap .filters.slim details.qmore{grid-column:1/-1;width:100%}" + M + ".qwrap .filters.slim details.qmore>.menubox{position:static!important;width:100%!important;max-width:none!important;margin-top:8px;box-shadow:none;display:grid;grid-template-columns:1fr 1fr;gap:8px}" + M + ".qwrap .filters.slim details.qmore>.menubox .mf-h{grid-column:1/-1}",
  M + ".qwrap .filters.slim{border:0;padding:0;background:none;box-shadow:none}" + "html[data-mw]:not([data-mwfilters]) .qwrap .filters.slim>:not(input):not([data-clearspecial]){display:none!important}",
  M + "#mwfilter{display:inline-flex;align-items:center}" + M + ".qchips{flex-wrap:nowrap!important;overflow-x:auto;scrollbar-width:none;margin-right:-12px;padding-right:12px}" + M + ".qchips::-webkit-scrollbar{display:none}" + M + ".qchip{flex:none}",
  M + ".qwrap{padding:0;border:0;background:none;box-shadow:none;overflow:visible}" + M + ".qpager{padding:6px 10px;gap:6px 10px}" + M + ".qpager .seg," + M + ".qpager .qp-fold{display:none}",
  M + "#qtable .acard .clline," + M + "#qtable .acard .irdarrow," + M + "#qtable .acard .irdpill{display:none}" + M + "#qtable .acard{padding:12px 14px}",
  // review window
  M + "#dialog[open]," + M + "#fcdlg[open]{width:100vw!important;max-width:none!important;height:100vh;height:100dvh;max-height:none!important;margin:0;border:0!important;border-radius:0!important;padding:0 14px calc(84px + env(safe-area-inset-bottom,0px))!important;overflow-y:auto;overflow-x:hidden}",
  M + "#rvnav{top:0!important;margin:0 -14px 8px;padding:8px 14px!important;gap:6px!important;border-bottom:1px solid var(--border);background:var(--card)!important}" + M + "#rvnav h2{font-size:17px}" + M + "#rvnav :is(#ls3focus,#ls3draftst)," + M + "#ls3tabs{display:none!important}",
  M + "#rvnav [data-rvprev]," + M + "#rvnav [data-rvnext]{font-size:0;width:44px;padding:0}" + M + "#rvnav [data-rvprev]::before{content:'\\2190';font-size:18px}" + M + "#rvnav [data-rvnext]::before{content:'\\2192';font-size:18px}" + M + "#rvclose{width:44px;padding:0}",
  M + "#citation{font-size:18px;line-height:1.35;font-weight:700;color:var(--fg);margin:4px 0 8px}",
  M + ".rvc-v," + M + "#rvind," + M + ".rvc-edit{min-width:0;max-width:100%}" + M + ".rvc-edit input{min-width:0;width:100%}" + M + ".rvc section," + M + ".rvc-r{grid-template-columns:minmax(76px,28%) minmax(0,1fr)}",
  M + "#rvgrid{grid-template-columns:minmax(0,1fr)!important}" + M + "#rvgrid>*{min-width:0;max-width:100%}" + M + "#dialog #detail{max-height:none!important;overflow:visible!important}",
  M + "#p1rr:not([hidden])," + M + "#mwbar{display:grid;gap:8px;position:fixed;left:0;right:0;bottom:0;z-index:6;margin:0;padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px));background:var(--card);border-top:1px solid var(--border)}",
  M + "#p1rr:not([hidden]){grid-template-columns:1fr 1fr}" + M + "#p1rr .btn{min-height:48px;font-size:16px}" + M + "#p1rr .btn[aria-pressed=true]{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}",
  M + "#review>div{flex-wrap:wrap}" + M + "#review>div>.btn{flex:1 1 140px}",
  // one-by-one screening
  M + "#fcdlg .fchead{position:sticky;top:0;z-index:4;margin:0 -14px;padding:6px 14px;background:var(--card);border-bottom:1px solid var(--border)}" + M + "#fcdlg .alcx{min-width:44px;min-height:44px;font-size:22px}" + M + "#fcdlg .fct{font-size:19px;line-height:1.3;margin:12px 0 6px}",
  M + "#fcdlg kbd," + M + "#fcdlg .sdkeys," + M + "#fcdlg .fcnav," + M + "#fcdlg .fcnav+.sub{display:none}" + M + "#fcdlg .fcabs{max-height:none!important;overflow:visible!important;padding-right:0}",
  M + "#fcdlg .fcjump{flex-wrap:nowrap;overflow-x:auto}" + M + "#mwbar{grid-template-columns:56px 1fr 56px}" + M + "#mwbar .btn{min-height:48px;font-size:16px}",
  M + "#fcdlg .fcside{display:none}",
  M + "#fcdlg.mw-sheet .fcside{display:grid;position:fixed;top:auto;left:0;right:0;bottom:calc(69px + env(safe-area-inset-bottom,0px));max-height:min(74vh,74dvh);overflow-y:auto;overscroll-behavior:contain;z-index:5;border-radius:16px 16px 0 0;padding:16px 14px;background:var(--card);border-top:1px solid var(--border);box-shadow:0 0 0 100vmax #0b151b73;animation:mwup .18s ease-out}",
  M + "#fcdlg.mw-sheet .sdrow{grid-template-columns:1fr 1fr}" + M + "#fcdlg .sdcard{min-height:56px;font-size:15px}" + M + "#fcdlg .sdcrit label{display:flex;flex-direction:row;justify-content:flex-start;text-align:left;min-height:44px;align-items:center}" + M + "#fcdlg .sdcrit label .sub{display:block}" + M + "#fcdlg .fcside:focus{outline:0}" + M + "#fcdlg .sdcrit input{width:22px;height:22px;margin:0}",
  "@keyframes mwup{from{transform:translateY(24px);opacity:.4}}@media(prefers-reduced-motion:reduce){" + M + "#fcdlg.mw-sheet .fcside{animation:none}}",
].join("");
