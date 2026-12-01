"use strict";

// Общее для страниц iof-web: каркас с боковым меню, форматирование, иконки, загрузка данных
// и автообновление. С параметром ?demo страницы работают на встроенных примерах (demo.js), без сервера.
// Подключается в <head> без defer: панель всегда тёмная до первой отрисовки.

const DEMO = new URLSearchParams(location.search).has("demo");
const $ = (sel) => document.querySelector(sel);

// Хранилище браузера только для мелких настроек вида, может быть недоступно
const prefs = {
  get(key, def) {
    try { const v = localStorage.getItem("iof-web." + key); return v === null ? def : v; } catch { return def; }
  },
  set(key, value) {
    try { localStorage.setItem("iof-web." + key, value); } catch { /* приватный режим */ }
  },
};

// Только тёмная тема. Старый выбор в localStorage и тема ОС больше не учитываются.
document.documentElement.dataset.theme = "dark";


// Локальные Lucide SVG, без загрузок и зависимостей. Лицензии исходных иконок:
/*
 * ISC License
 *
 * Copyright (c) 2026 Lucide Icons and Contributors
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * ---
 *
 * The following Lucide icons are derived from the Feather project:
 *
 * airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out
 *
 * The MIT License (MIT) (for the icons listed above)
 *
 * Copyright (c) 2013-present Cole Bemis
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 */
const PANEL_ICONS = {
  "LayoutGrid": "<rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\" />",
  "Activity": "<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\" />",
  "ShieldCheck": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\" /><path d=\"m9 12 2 2 4-4\" />",
  "Route": "<path d=\"M9 5h8.5a1 1 0 010 7h-11a1 1 0 000 7H15\" /><circle cx=\"18\" cy=\"19\" r=\"3\" /><circle cx=\"6\" cy=\"5\" r=\"3\" />",
  "ListChecks": "<path d=\"M13 5h8\" /><path d=\"M13 12h8\" /><path d=\"M13 19h8\" /><path d=\"m3 17 2 2 4-4\" /><path d=\"m3 7 2 2 4-4\" />",
  "History": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /><path d=\"M3 3v5h5\" /><path d=\"M12 7v5l4 2\" />",
  "Wrench": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z\" />",
  "MessageCircle": "<path d=\"M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719\" />",
  "GitBranch": "<path d=\"M15 6a9 9 0 0 0-9 9V3\" /><circle cx=\"18\" cy=\"6\" r=\"3\" /><circle cx=\"6\" cy=\"18\" r=\"3\" />",
  "Settings2": "<path d=\"M14 17H5\" /><path d=\"M19 7h-9\" /><circle cx=\"17\" cy=\"17\" r=\"3\" /><circle cx=\"7\" cy=\"7\" r=\"3\" />",
  "Server": "<rect width=\"20\" height=\"8\" x=\"2\" y=\"2\" rx=\"2\" ry=\"2\" /><rect width=\"20\" height=\"8\" x=\"2\" y=\"14\" rx=\"2\" ry=\"2\" /><line x1=\"6\" x2=\"6.01\" y1=\"6\" y2=\"6\" /><line x1=\"6\" x2=\"6.01\" y1=\"18\" y2=\"18\" />",
  "Sun": "<circle cx=\"12\" cy=\"12\" r=\"4\" /><path d=\"M12 2v2\" /><path d=\"M12 20v2\" /><path d=\"m4.93 4.93 1.41 1.41\" /><path d=\"m17.66 17.66 1.41 1.41\" /><path d=\"M2 12h2\" /><path d=\"M20 12h2\" /><path d=\"m6.34 17.66-1.41 1.41\" /><path d=\"m19.07 4.93-1.41 1.41\" />",
  "Moon": "<path d=\"M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401\" />",
  "Monitor": "<rect width=\"20\" height=\"14\" x=\"2\" y=\"3\" rx=\"2\" /><line x1=\"8\" x2=\"16\" y1=\"21\" y2=\"21\" /><line x1=\"12\" x2=\"12\" y1=\"17\" y2=\"21\" />",
  "ChevronRight": "<path d=\"m9 18 6-6-6-6\" />",
  "Menu": "<path d=\"M4 5h16\" /><path d=\"M4 12h16\" /><path d=\"M4 19h16\" />",
  "X": "<path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />",
  "ArrowLeft": "<path d=\"m12 19-7-7 7-7\" /><path d=\"M19 12H5\" />",
  "ArrowRight": "<path d=\"M5 12h14\" /><path d=\"m12 5 7 7-7 7\" />",
  "Check": "<path d=\"M20 6 9 17l-5-5\" />",
  "CircleAlert": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\" /><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\" />",
  "CircleCheck": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"m16 9-5.5 5.5L8 12\" />",
  "CircleDashed": "<path d=\"M10.1 2.182a10 10 0 0 1 3.8 0\" /><path d=\"M13.9 21.818a10 10 0 0 1-3.8 0\" /><path d=\"M17.609 3.721a10 10 0 0 1 2.69 2.7\" /><path d=\"M2.182 13.9a10 10 0 0 1 0-3.8\" /><path d=\"M20.279 17.609a10 10 0 0 1-2.7 2.69\" /><path d=\"M21.818 10.1a10 10 0 0 1 0 3.8\" /><path d=\"M3.721 6.391a10 10 0 0 1 2.7-2.69\" /><path d=\"M6.391 20.279a10 10 0 0 1-2.69-2.7\" />",
  "Clock3": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 6v6h4\" />",
  "ExternalLink": "<path d=\"M15 3h6v6\" /><path d=\"M10 14 21 3\" /><path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\" />",
  "Pencil": "<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\" /><path d=\"m15 5 4 4\" />",
  "Plus": "<path d=\"M5 12h14\" /><path d=\"M12 5v14\" />",
  "RefreshCw": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\" /><path d=\"M21 3v5h-5\" /><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\" /><path d=\"M8 16H3v5\" />",
  "Search": "<path d=\"m21 21-4.34-4.34\" /><circle cx=\"11\" cy=\"11\" r=\"8\" />",
  "Terminal": "<path d=\"M12 19h8\" /><path d=\"m4 17 6-6-6-6\" />",
  "Trash2": "<path d=\"M10 11v6\" /><path d=\"M14 11v6\" /><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\" /><path d=\"M3 6h18\" /><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\" />",
  "ArrowDownToLine": "<path d=\"M12 17V3\" /><path d=\"m6 11 6 6 6-6\" /><path d=\"M19 21H5\" />",
  "Copy": "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\" /><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\" />",
  "Download": "<path d=\"M12 15V3\" /><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /><path d=\"m7 10 5 5 5-5\" />",
  "RotateCw": "<path d=\"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8\" /><path d=\"M21 3v5h-5\" />",
  "LoaderCircle": "<path d=\"M21 12a9 9 0 1 1-6.219-8.56\" />"
};
function panelIcon(name, className = "") {
  const aliases = { refresh: "RefreshCw", settings: "Settings2", clock: "Clock3", trash: "Trash2", alert: "CircleAlert" };
  const key = aliases[name] || String(name).replace(/(^|[-_])([a-z])/g, (_, sep, c) => c.toUpperCase());
  return `<svg${className ? ` class="${esc(className)}"` : ""} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PANEL_ICONS[key] || PANEL_ICONS.CircleDashed}</svg>`;
}

// Оболочка переносит существующие элементы, сохраняя ссылки, ID и слушатели страниц.
// renderPanelShell({ controllerName }) можно вызывать после получения данных, без новых запросов.
function renderPanelShell({ controllerName } = {}) {
  const shell = $(".shell"), sidebar = $("#sidebar");
  if (!shell || !sidebar) return;
  const content = shell.querySelector(".content");
  const main = content?.querySelector("main");
  const topbar = content?.querySelector(":scope > .page-head");
  if (!main || !topbar) return;
  if (controllerName !== undefined) {
    const name = $("#shell-controller-name");
    if (name) name.textContent = String(controllerName || "Управляющий сервер");
  }
  const detail = $("#shell-controller-detail");
  if (detail) detail.textContent = DEMO ? "Управляющий / демо" : "Управление сетью";
  if (shell.dataset.consoleShell) return;
  shell.dataset.consoleShell = "true";
  main.id ||= "main-content";
  main.tabIndex = -1;
  const skip = document.createElement("a");
  skip.className = "p-skip";
  skip.href = "#" + main.id;
  skip.textContent = "Перейти к содержимому";
  skip.addEventListener("click", (event) => { event.preventDefault(); main.focus(); });
  shell.prepend(skip);

  const title = topbar.querySelector(".page-title");
  let pageHead = main.querySelector(":scope > .console-page-head, :scope > .p-pageHead");
  if (!pageHead && title) {
    pageHead = document.createElement("div");
    pageHead.className = "console-page-head";
    main.prepend(pageHead);
  }
  if (title) pageHead.append(title);
  const controls = topbar.querySelector(".controls");
  if (controls) {
    const pageActions = document.createElement("div");
    pageActions.className = "controls";
    for (const child of [...controls.children]) {
      if (!child.matches("#stamp, #auto, #refresh") && !child.querySelector("#stamp, #auto, #refresh")) pageActions.append(child);
    }
    if (pageActions.children.length && pageHead) pageHead.append(pageActions);
    controls.classList.add("p-topbarRight");
    const refresh = controls.querySelector("#refresh");
    if (refresh) { refresh.title = "Обновить данные"; refresh.setAttribute("aria-label", "Обновить данные"); }
  }

  const breadcrumb = document.createElement("nav");
  breadcrumb.className = "p-breadcrumb";
  breadcrumb.setAttribute("aria-label", "Хлебные крошки");
  const menu = topbar.querySelector("#menu-btn");
  if (menu) {
    menu.innerHTML = panelIcon("Menu");
    menu.setAttribute("aria-label", "Открыть меню");
    menu.setAttribute("aria-haspopup", "dialog");
    breadcrumb.append(menu);
  }
  const current = sidebar.querySelector('[aria-current="page"]');
  const section = current?.querySelector("span")?.textContent || title?.querySelector("h1")?.textContent || "Сеть";
  const sectionLabel = document.createElement("span");
  sectionLabel.textContent = section;
  sectionLabel.setAttribute("aria-current", "page");
  const product = document.createElement("span");
  product.textContent = "iof-web";
  breadcrumb.append(product);
  breadcrumb.insertAdjacentHTML("beforeend", panelIcon("ChevronRight"));
  breadcrumb.append(sectionLabel);
  const nodeTitle = title?.querySelector("#node-title");
  if (nodeTitle) {
    sectionLabel.removeAttribute("aria-current");
    const nodeCrumb = document.createElement("code");
    nodeCrumb.setAttribute("aria-current", "page");
    const sync = () => { nodeCrumb.textContent = nodeTitle.textContent; };
    sync();
    new MutationObserver(sync).observe(nodeTitle, { childList: true, characterData: true, subtree: true });
    breadcrumb.insertAdjacentHTML("beforeend", panelIcon("ChevronRight"));
    breadcrumb.append(nodeCrumb);
  }
  topbar.prepend(breadcrumb);
  if (!controls) {
    const operations = document.createElement("a");
    operations.className = "p-iconButton";
    operations.href = "operations.html";
    operations.setAttribute("aria-label", "Открыть операции");
    operations.innerHTML = panelIcon("History");
    topbar.append(operations);
  }
  if (DEMO) {
    const bar = document.createElement("div");
    bar.className = "p-demoBar";
    bar.innerHTML = '<span><span class="p-demoDot" aria-hidden="true"></span>Демонстрация / все данные учебные</span>';
    content.prepend(bar);
  }
}

// Drawer: модальная навигация с inert фоном, циклом Tab и возвратом фокуса.
function initDrawer() {
  const btn = $("#menu-btn"), sidebar = $("#sidebar"), content = $(".shell > .content");
  if (!btn || !sidebar || !content) return;
  const media = matchMedia("(max-width: 900px)");
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.setAttribute("aria-hidden", "true");
  document.body.append(scrim);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "p-iconButton console-drawer-close";
  close.setAttribute("aria-label", "Закрыть меню");
  close.innerHTML = panelIcon("X");
  sidebar.prepend(close);
  let previous = null;
  const isOpen = () => document.body.classList.contains("nav-open");
  const focusable = () => [...sidebar.querySelectorAll('a[href], button:not(:disabled), [tabindex="0"]')].filter((el) => el.getClientRects().length);
  const toggle = (open, returnFocus = true) => {
    if (open === isOpen()) return;
    if (open) previous = document.activeElement;
    document.body.classList.toggle("nav-open", open);
    btn.setAttribute("aria-expanded", String(open));
    content.inert = open;
    if (open) {
      sidebar.setAttribute("role", "dialog");
      sidebar.setAttribute("aria-modal", "true");
      (sidebar.querySelector('.nav [aria-current="page"]') || close).focus();
    } else {
      sidebar.removeAttribute("role");
      sidebar.removeAttribute("aria-modal");
      if (returnFocus && previous?.isConnected) previous.focus();
    }
  };
  btn.addEventListener("click", () => toggle(!isOpen()));
  close.addEventListener("click", () => toggle(false));
  scrim.addEventListener("click", () => toggle(false));
  sidebar.addEventListener("click", (e) => { if (e.target.closest("a[href]")) toggle(false); });
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); toggle(false); }
    if (e.key !== "Tab") return;
    const items = focusable(), first = items[0], last = items.at(-1);
    if (!items.length) { e.preventDefault(); sidebar.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  media.addEventListener("change", () => {
    if (!media.matches) toggle(false, false);
  });
}

// Сохраняем demo без повторных ? и без потери hash.
function keepDemoInLinks() {
  if (!DEMO) return;
  document.querySelectorAll(".shell a[href]").forEach((a) => {
    if (a.getAttribute("href").startsWith("#")) return;
    const url = new URL(a.href);
    if (url.origin !== location.origin) return;
    url.searchParams.set("demo", "");
    a.href = url.href;
  });
  const chip = $("#demo-chip");
  if (chip) chip.hidden = false;
}

// Подтверждение только возвращает выбор; запросы и операции остаются в коде страницы.
function confirmOperation({ title = "Подтвердить действие", target = "", description = "", phrase = "", destructive = false } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "p-dialog";
    dialog.setAttribute("aria-labelledby", "panel-confirm-title");
    dialog.setAttribute("aria-describedby", "panel-confirm-description");
    dialog.innerHTML = `<div class="p-dialogShell"><header class="p-dialogHead"><h2 id="panel-confirm-title">${esc(title)}</h2><button type="button" class="p-iconButton" data-confirm-close aria-label="Закрыть окно">${panelIcon("X")}</button></header><form><div class="p-dialogBody"><div class="p-targetLine">${panelIcon("Server")}<div><span>Цель операции</span><strong>${esc(target || "Текущий сервер")}</strong></div></div><p id="panel-confirm-description" class="p-bodyText">${esc(description)}</p>${phrase ? `<label class="p-field">Для подтверждения введите \"${esc(phrase)}\"<input name="phrase" autocomplete="off" spellcheck="false" required aria-label="Подтверждение цели"></label>` : '<label class="p-checkbox"><input type="checkbox" name="accepted" required>Я понимаю последствия и подтверждаю действие</label>'}</div><footer class="p-dialogFoot"><button type="button" class="p-button" data-confirm-close>Отмена</button><button class="${destructive ? "p-dangerButton" : "p-primary"}" type="submit" disabled>Подтвердить</button></footer></form></div>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form"), submit = form.querySelector('[type="submit"]');
    const accepted = () => phrase ? form.elements.phrase.value === phrase : form.elements.accepted.checked;
    form.addEventListener("input", () => { submit.disabled = !accepted(); });
    form.addEventListener("submit", (e) => { e.preventDefault(); if (accepted()) dialog.close("confirmed"); });
    dialog.querySelectorAll("[data-confirm-close]").forEach((b) => b.addEventListener("click", () => dialog.close()));
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "confirmed";
      dialog.remove();
      if (previous?.isConnected) previous.focus();
      resolve(confirmed);
    }, { once: true });
    dialog.showModal();
    dialog.querySelector("[data-confirm-close]").focus();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  renderPanelShell();
  keepDemoInLinks();
  initDrawer();
});


// Форматирование

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}

function fmtMs(ms) {
  return ms < 1000 ? `${ms} мс` : `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)} с`;
}

function fmtUptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} д ${h} ч`;
  if (h > 0) return `${h} ч ${m} мин`;
  return `${m} мин`;
}

// Объём в гигабайтах: gb(число, делитель до ГБ), как в iof
function gb(v, div) {
  const g = v / div;
  return g >= 10 ? g.toFixed(0) : g.toFixed(1);
}

function fmtTime(ts) {
  return new Date(ts * 1000).toLocaleTimeString("ru-RU");
}

function fmtCreated(s) {
  // "2026-10-31 12:03:15" -> "31.10.2026"
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : esc(s);
}

function icon(level, cls = "ico") {
  const name = { good: "CircleCheck", warn: "CircleAlert", crit: "CircleAlert", none: "CircleDashed" }[level] || "CircleDashed";
  return panelIcon(name).replace("<svg ", `<svg class="${cls} ${level}" `);
}

function badge(level, text) {
  return `<span class="st">${icon(level)}<span>${esc(text)}</span></span>`;
}

// Ячейка Hysteria2 узла, как в iof status
function hy2Cell(n, withSub = true) {
  const h = n.hy2;
  if (!h.installed) return '<span class="muted">не установлена</span>';
  let main;
  if (h.state !== "active") main = badge("crit", `не работает (${h.state || "?"})`);
  else if (!h.udp) main = badge("crit", `не слушает :${h.port}`);
  else main = badge("good", `работает :${h.port}`);
  if (!withSub) return main;
  const sub = [h.version, hy2Access(h)].filter(Boolean).join(" / ");
  return main + (sub ? `<span class="sub-line">${esc(sub)}</span>` : "");
}

function hy2Access(h) {
  return h.auth === "password" ? "общий пароль" : h.auth === "userpass" ? `${h.users} польз.` : "";
}

// Оценка состояния узла и его ячейки, общие для "Обзора" и страницы узла. Пороги те же, что в iof status

function warnings(n) {
  if (!n.reachable) return [];
  const w = [];
  if (n.cpu.pct >= 90) w.push(`ЦП ${n.cpu.pct}%`);
  if (n.mem.pct >= 90) w.push(`память ${n.mem.pct}%`);
  if (n.disk.pct >= 80 && n.disk.pct < 90) w.push(`диск ${n.disk.pct}%`);
  return w;
}

function nodeLevel(n) {
  if (!n.reachable || n.issues.length) return "crit";
  return warnings(n).length ? "warn" : "good";
}

// Одна оценка для строк узлов на всех страницах; причины остаются видимыми и без цвета.
function nodeRowClass(n) {
  const level = nodeLevel(n);
  return level === "good" ? "" : `is-${level}`;
}

function nodeNotice(n) {
  const notes = n.reachable ? [...n.issues, ...warnings(n)] : ["нет связи по SSH"];
  return notes.length ? `<span class="sub-line node-status">${badge(nodeLevel(n), notes.join("; "))}</span>` : "";
}

function awgCell(n) {
  const a = n.awg;
  if (a.state === "running") {
    return badge("good", `работает :${a.port}`) +
      `<span class="sub-line">${a.peers} ${plural(a.peers, ["клиент", "клиента", "клиентов"])} / онлайн ${a.online}</span>`;
  }
  if (a.state === "stopped") return badge("crit", "контейнер остановлен");
  return '<span class="muted">не установлен</span>';
}

function meter(label, pct, warnAt, critAt, sub) {
  const level = critAt && pct >= critAt ? "crit" : pct >= warnAt ? "warn" : "";
  const width = Math.max(0, Math.min(100, pct));
  return `<div class="meter" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
    <div class="top">${level ? icon(level) : ""}<span>${pct}%</span></div>
    <div class="track"><i class="${level}" data-w="${width}"></i></div>
    <span class="sub-line">${esc(sub)}</span>
  </div>`;
}

// Ширина полосок meter через CSSOM: inline style= запрещён политикой CSP сервера
function applyWidths(root) {
  root.querySelectorAll(".track i[data-w]").forEach((i) => { i.style.width = i.dataset.w + "%"; });
}

// Ссылка на страницу узла
function nodeHref(name) {
  return `node.html${DEMO ? "?demo" : ""}#n=${encodeURIComponent(name)}`;
}

function emptyList(text, cmd) {
  return `<p class="empty">${esc(text)}${cmd ? `<br><code>${esc(cmd)}</code>` : ""}</p>`;
}

// Копирование в буфер. navigator.clipboard есть только в безопасном контексте
// (https или 127.0.0.1 через SSH-туннель), иначе запасной путь через textarea
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "sr-only";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

let toastTimer = null;
function toast(text) {
  let el = $("#toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

// Плашка и отметка в меню о незавершённом переносе управляющего сервера (поле migrate в ответах панели).
// На самой странице "Перенос" плашки нет
// Куда уходят уведомления iof одного типа (страницы "Сервис" и "Безопасность"). bot - через бота:
// {username, subs: {тип: сколько админов подписано}}; chat - TG_TOKEN и TG_CHAT в iof.env (без бота туда
// уходят только узлы и аудит). -> [ячейка для kv, подсказка или ""]
function tgView(bot, chat, kind, title) {
  const page = `<a href="bot.html${DEMO ? "?demo" : ""}">\"Телеграм бот\"</a>`;
  if (bot) {
    const n = (bot.subs || {})[kind] || 0;
    const name = bot.username ? ` @${esc(bot.username)}` : "";
    return [`через бота${name}<span class="sub-line">${n
      ? badge("good", `получают ${n} ${plural(n, ["админ", "админа", "админов"])}`)
      : badge("warn", "нет подписчиков")}</span>`,
    n ? "" : `Отметь админам \"${title}\" на странице ${page}.`];
  }
  if (chat) {
    return [badge("good", "в TG_CHAT из iof.env"),
      `Бот выключен, поэтому сообщения идут в <code>TG_CHAT</code> из <code>/root/iof/iof.env</code>. Через бота (страница ${page}) они приходят каждому админу, кому отмечены.`];
  }
  return [badge("none", "не настроен"), `Сообщения в Telegram: включи бота на странице ${page} и отметь админам \"${title}\".`];
}

function renderMigrate(m) {
  const badge = $("#nav-migrate");
  badge.hidden = !m;
  badge.textContent = m ? (m.role === "source" ? "идёт" : "завершить") : "";
  const el = $("#migrate-banner");
  if (!el) return;
  el.hidden = !m;
  if (!m) return;
  const link = `migrate.html${DEMO ? "?demo" : ""}`;
  el.innerHTML = m.role === "source"
    ? `${icon("warn")}<div>Идёт перенос управления на <b>${esc(m.peer)}</b>, изменения на этом сервере заблокированы. <a href="${link}">Подробнее</a></div>`
    : `${icon("warn")}<div>Этот сервер принимает управление от <b>${esc(m.peer)}</b>. Проверь, что все узлы на связи, и <a href="${link}">заверши перенос</a></div>`;
}


// Формы с задачей iof: "Добавить сервер" и "Перенос". Поля входа на сервер: #f-host, #f-port,
// #f-user, радио auth, #f-password, #f-key, #f-keyfile, #toggle-pass, #pubkey-cmd, #copy-pubkey,
// #secret-note. Карточка задачи: #job, #job-title, #job-state, #job-result, #job-log

const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;

const JOB_STATES = {
  running: ["none", "выполняется..."],
  ok: ["good", "готово"],
  warn: ["warn", "готово с ошибками"],
  error: ["crit", "ошибка"],
};

async function getJson(url, signal) {
  const r = await fetch(url, { cache: "no-store", credentials: "same-origin", signal });
  if (r.status === 401) location.replace("login.html");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Изменения только POST с JSON и заголовком X-IOF-Request: по ним сервер отсекает запросы с чужих сайтов
async function postJson(url, data) {
  const r = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-IOF-Request": "1" },
    body: JSON.stringify(data),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== "api/login") location.replace("login.html");
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}

function authMode() {
  return document.querySelector('input[name="auth"]:checked').value;
}

// Хост, порт, пользователь и пароль или ключ, те же правила, что у iof. Ошибки кладёт в errors
// по селекторам полей
function collectLogin(errors) {
  const v = (id) => $(id).value.trim();
  const data = { host: v("#f-host"), port: v("#f-port") || "22", user: v("#f-user") || "root", auth: authMode() };
  if (!HOST_RE.test(data.host)) errors["#f-host"] = "IPv4 или домен: латиница, цифры, точка, дефис";
  const port = Number(data.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors["#f-port"] = "1-65535";
  if (!USER_RE.test(data.user)) errors["#f-user"] = "строчная латиница, цифры, _ и -";
  if (data.auth === "password") {
    data.password = $("#f-password").value;
    if (!data.password) errors["#f-password"] = "введи пароль";
  } else if (data.auth === "key") {
    data.key = $("#f-key").value;
    if (!/PRIVATE KEY|PuTTY/.test(data.key)) errors["#f-key"] = "вставь приватный ключ целиком";
  }
  return data;
}

// После отправки секреты в странице больше не нужны
function clearSecrets() {
  $("#f-password").value = "";
  $("#f-key").value = "";
}

function showErrors(errors) {
  document.querySelectorAll(".field-error").forEach((e) => e.remove());
  document.querySelectorAll("[aria-invalid]").forEach((e) => e.removeAttribute("aria-invalid"));
  for (const [sel, text] of Object.entries(errors)) {
    const input = $(sel);
    input.setAttribute("aria-invalid", "true");
    const p = document.createElement("p");
    p.className = "field-error";
    p.textContent = text;
    input.closest(".field").appendChild(p);
  }
  // Фокус на первое поле с ошибкой по порядку на странице
  const first = document.querySelector('[aria-invalid="true"]');
  if (first) first.focus();
}

function formError(text, sel = "#form-error") {
  const el = $(sel);
  el.hidden = !text;
  el.innerHTML = text ? `${icon("crit")} ${esc(text)}` : "";
}

// Команда для сервера, которая добавляет ключ iof в authorized_keys
function pubkeyCommand(pubkey) {
  return pubkey
    ? `mkdir -p ~/.ssh && echo '${pubkey}' >> ~/.ssh/authorized_keys && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys`
    : "Ключа iof ещё нет: он создаётся при первом добавлении сервера по паролю или ключу.";
}

// Переключатель способа входа, показ пароля, ключ из файла и копирование команды с ключом iof
function initLoginForm() {
  document.querySelectorAll('input[name="auth"]').forEach((r) => r.addEventListener("change", () => {
    document.querySelectorAll(".auth-pane").forEach((p) => { p.hidden = p.dataset.auth !== authMode(); });
    $("#secret-note").hidden = authMode() === "installed";
  }));
  $("#toggle-pass").addEventListener("click", () => {
    const p = $("#f-password");
    p.type = p.type === "password" ? "text" : "password";
    $("#toggle-pass").textContent = p.type === "password" ? "Показать" : "Скрыть";
  });
  // Файл ключа читается в браузере и уходит на сервер только при отправке формы
  $("#f-keyfile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (f) $("#f-key").value = await f.text();
    e.target.value = "";
  });
  $("#copy-pubkey").addEventListener("click", async () => {
    toast(await copyText($("#pubkey-cmd").textContent) ? "Команда скопирована" : "Не удалось скопировать");
  });
}

// Задача страницы: запущенная с неё (id), иначе последняя задача этого вида (node или migrate)
async function pageJob(kind, id, demoJobs, signal) {
  const jobs = DEMO ? demoJobs() : (await getJson("api/jobs", signal)).jobs;
  return jobs.find((j) => j.id === id) || jobs.find((j) => (j.kind || "node") === kind);
}

// Шапка и лог карточки задачи, итог под шапкой страница задаёт через jobResult.
// Возвращает уровень значка: good, warn, crit или none
function renderJobCard(job) {
  const card = $("#job");
  if (!job) { card.hidden = true; return null; }
  card.hidden = false;
  const [lvl, label] = JOB_STATES[job.state] || JOB_STATES.error;
  $("#job-title").textContent = job.title;
  $("#job-state").innerHTML = job.state === "running"
    ? `<span class="st"><span class="spinner" aria-hidden="true"></span>${label}</span>` : badge(lvl, label);

  const log = $("#job-log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
  log.textContent = job.log.join("\n");
  if (atBottom) log.scrollTop = log.scrollHeight;
  return lvl;
}

function jobResult(lvl, html) {
  $("#job-result").className = html ? `note ${lvl}` : "";
  $("#job-result").innerHTML = html || "";
}

// Задача страницы и её опрос раз в секунду, пока идёт. render(job) получает задачу или undefined,
// done(job) вызывается, когда закончилась задача, запущенная с этой страницы (start).
// all: показывать последнюю задачу этого вида, иначе только идущую или запущенную отсюда
function watchJob({ kind, demoJobs, render, done, all = true }) {
  const w = { id: null, shown: null, timer: null, kind: null, request: null, ready: false };
  const getKind = () => typeof kind === "function" ? kind() : kind;
  async function poll() {
    clearTimeout(w.timer);
    const current = getKind();
    if (w.kind !== current) {
      Object.assign(w, { kind: current, ready: false, shown: w.id });
    }
    w.request?.abort();
    const request = w.request = new AbortController();
    const card = $("#job");
    const finish = w.ready ? null : skeleton(card, skeletonJob(Boolean(w.id)));
    if (finish) card.hidden = false;
    const active = () => request === w.request && current === getKind();
    try {
      const job = await pageJob(current, w.id, demoJobs, request.signal);
      if (!active()) return;
      finish?.();
      w.ready = true;
      const visible = job && (all || job.state === "running" || job.id === w.shown);
      if (visible) w.shown = job.id;
      render(visible ? job : undefined);
      if (job && job.state === "running") {
        w.timer = setTimeout(poll, 1000);
      } else if (job && job.id === w.id) {
        w.id = null;
        done?.(job);
      }
    } catch {
      if (active()) {
        if (finish) {
          finish();
          render(undefined);
        }
        w.ready = true;
        w.timer = setTimeout(poll, 3000);
      }
    }
  }
  return {
    poll,
    start(id) { w.id = id; w.shown = id; w.ready = false; poll(); },
    hide() { w.shown = null; render(undefined); },
    reset() { w.id = null; w.shown = null; render(undefined); poll(); },
  };
}

// Причина из вывода iof: строка после "Не удалось (N)..." или "Ошибки (N):", иначе "Ошибка: ..."
function failReason(log) {
  const i = log.findIndex((l) => l.startsWith("Не удалось (") || l.startsWith("Ошибки ("));
  if (i >= 0 && log[i + 1]) return log[i + 1].trim().split(/\s{2,}/).pop();
  const err = log.find((l) => l.startsWith("Ошибка: "));
  return err ? err.slice(8) : "";
}


// Заглушка занимает место содержимого, сохраняя его DOM и значения полей до ответа.
// Завершение старого запроса не убирает заглушку нового.
const skeletons = new WeakMap();

function skeleton(el, html) {
  skeletons.get(el)?.();
  const template = document.createElement("template");
  template.innerHTML = html;
  const parts = [...template.content.children];
  for (const part of parts) {
    part.classList.add("skeleton-part");
    part.setAttribute("aria-hidden", "true");
  }
  el.append(template.content);
  el.classList.add("skeleton-active");
  el.setAttribute("aria-busy", "true");
  function finish() {
    if (skeletons.get(el) !== finish) return;
    parts.forEach((part) => part.remove());
    el.classList.remove("skeleton-active");
    el.removeAttribute("aria-busy");
    skeletons.delete(el);
  }
  skeletons.set(el, finish);
  return finish;
}

function skeletonBar(size = "medium", shape = "line") {
  return `<span class="skeleton-slot skeleton-${shape}"><i class="skeleton-fill skeleton-${size}"></i></span>`;
}

function skeletonHealth() {
  return `<span class="skeleton-fill big-ico"></span><div class="skeleton-grow">
    ${skeletonBar("medium", "heading")}${skeletonBar("long")}</div>`;
}

function skeletonMeter() {
  return `<div class="meter">${skeletonBar("short", "sub")}${skeletonBar("full", "track")}${skeletonBar("medium", "sub")}</div>`;
}

function skeletonLinks(count, url = false) {
  return `<ol class="links">${Array.from({ length: count }, () => `<li class="link">
    <div class="link-main">${skeletonBar()}${url ? skeletonBar("long", "sub") : ""}</div>
    <div class="link-actions">${skeletonBar("medium", "button")}${url ? skeletonBar("short", "button") : ""}</div>
  </li>`).join("")}</ol>`;
}

function skeletonJob(log = true) {
  return `<div class="card-head">${skeletonBar()}${skeletonBar("short")}</div>${log
    ? `<div class="skeleton-log">${skeletonBar("long")}${skeletonBar("medium")}</div>` : ""}`;
}

function skeletonFields(count) {
  return `<div class="form-grid">${Array.from({ length: count }, () =>
    `<div class="field">${skeletonBar("short")}${skeletonBar("full", "field")}</div>`).join("")}</div>`;
}

function skeletonTable(labels, classes, count, meters = false, head = "") {
  const cells = labels.map((label, i) => {
    const nodes = classes === "nodes";
    const name = i === 0;
    const action = classes === "admins" && i === labels.length - 1;
    const meter = meters && i >= 4 && i <= 6;
    const attrs = name ? `class="${nodes ? "cell-node" : "cell-name"}"`
      : action ? 'class="cell-act"' : `data-label="${esc(label)}"`;
    return `<td ${attrs}>${meter ? skeletonMeter() : skeletonBar("medium", action ? "button" : "line")}
      ${name ? skeletonBar("short", "sub") : ""}</td>`;
  }).join("");
  return `<table class="${classes}">${head || `<thead><tr>${labels.map((label) => `<th>${esc(label)}</th>`).join("")}</tr></thead>`}
    <tbody>${`<tr>${cells}</tr>`.repeat(count)}</tbody></table>`;
}

// Шаблоны используют те же сетки, строки и отступы, что и готовые данные.
function skeletonMarkup(el, shape, count) {
  switch (shape) {
    case "summary": return Array.from({ length: 4 }, () => `<div>${skeletonBar("medium")}${skeletonBar("short", "value")}${skeletonBar("long", "sub")}</div>`).join("");
    case "network": return Array.from({ length: count }, () => `<div class="skeleton-networkRow"><span class="skeleton-fill"></span><div>${skeletonBar("medium")}${skeletonBar("long", "sub")}${skeletonBar("medium", "sub")}</div>${Array.from({ length: 4 }, () => `<div>${skeletonBar("long")}${skeletonBar("medium", "sub")}</div>`).join("")}</div>`).join("");
    case "protocols": return Array.from({ length: count }, () => `<div class="p-protocolRow"><div>${skeletonBar()}${skeletonBar("long", "sub")}</div><div>${skeletonBar()}${skeletonBar("medium", "sub")}</div>${skeletonBar("full", "button")}</div>`).join("");
    case "operations": return Array.from({ length: count }, () => `<div class="p-jobRow">${skeletonBar("short")}<span>${skeletonBar("long")}${skeletonBar("medium", "sub")}</span>${skeletonBar("medium", "pill")}</div>`).join("");
    case "routes": return Array.from({ length: count }, () => `<div class="p-relayRow"><div class="skeleton-grow">${skeletonBar("long")}${skeletonBar("medium", "sub")}</div>${skeletonBar("short", "button")}</div>`).join("");
    case "services": return Array.from({ length: count }, () => `<div class="skeleton-service"><div>${skeletonBar()}${skeletonBar("long")}${skeletonBar("medium", "sub")}</div>${skeletonBar("full", "button")}</div>`).join("");
    case "note": return `<div class="skeleton-note">${skeletonBar("short", "heading")}${skeletonBar("long")}${skeletonBar("long")}${skeletonBar("medium")}</div>`;
    case "status-nodes": {
      const days = '<span class="status-day skeleton-fill"></span>'.repeat(30);
      return `<div class="status-node"><div class="status-node-head">${skeletonBar()}${skeletonBar("short")}</div>
        <div class="status-days">${days}</div></div>`.repeat(count);
    }
    case "status-events": {
      const row = `<li>${skeletonBar("short")}${skeletonBar()}</li>`;
      return `<ul class="status-events">${row.repeat(count)}</ul>`;
    }
    case "health": return skeletonHealth();
    case "kpis": return Array.from({ length: 5 }, () => `<div class="kpi">
      <div class="label">${skeletonBar()}</div><div class="value">${skeletonBar("short", "value")}</div>
      <div class="sub">${skeletonBar("long")}</div></div>`).join("");
    case "nodes": {
      const table = el.querySelector("table:not(.skeleton-part)");
      return skeletonTable([...table.querySelectorAll("th")].map((th) => th.textContent), "nodes",
        table.tBodies[0].rows.length || count, count === 3, table.tHead.outerHTML);
    }
    case "admins": return skeletonTable(["Админ", "ID", "Роль", "Звук в тихие часы", "Добавлен", "Удалить"], "admins",
      el.querySelector("tbody")?.rows.length || count);
    case "notify": return skeletonTable(["Админ", "Узлы", "Аудит", "Ночное обслуживание", "Обновления", "Доступ к РФ", "Админы"],
      "admins notify", el.querySelector("tbody")?.rows.length || count);
    case "kv":
    case "resources": {
      const keys = el.querySelectorAll("dt:not(.skeleton-part)");
      return Array.from({ length: keys.length || count }, (_, i) => {
        const meter = shape === "resources" && i >= 2 && i <= 4 && (!keys.length || keys[i].nextElementSibling.querySelector(".meter"));
        return `<dt>${skeletonBar("short")}</dt><dd>${meter ? skeletonMeter() : skeletonBar("long")}</dd>`;
      }).join("");
    }
    case "groups":
    case "list": return Array.from({ length: el.querySelectorAll(".item:not(.skeleton-part), .group-item:not(.skeleton-part)").length || count }, () =>
      `<div class="${shape === "groups" ? "group-item" : "item"}">
        <div class="item-head">${skeletonBar()}${skeletonBar("short")}</div>${skeletonBar("medium", "sub")}</div>`).join("");
    case "checks":
    case "jobs": {
      const rows = el.querySelectorAll("summary").length || count;
      const items = `<li><div class="skeleton-summary">
        ${skeletonBar("short")}${skeletonBar("medium")}${skeletonBar("short")}</div></li>`.repeat(rows);
      return shape === "checks" ? `<ul class="checks">${items}</ul>` : items;
    }
    case "settings": return Array.from({ length: count }, () => `<li><div class="skeleton-grow">
      ${skeletonBar()}${skeletonBar("long")}</div>${skeletonBar("short", "switch")}</li>`).join("");
    case "form": return `<div class="card-head">${skeletonBar()}</div>
      <div class="pad">${skeletonFields(count)}</div><div class="btn-row">${skeletonBar("medium", "button")}</div>`;
    case "detail":
    case "hy2-detail": return `<div class="card-head"><div class="skeleton-grow">${skeletonBar()}${skeletonBar("medium", "sub")}</div>
      ${skeletonBar("medium", "button")}</div>${shape === "hy2-detail"
      ? `<div class="group-body">${skeletonLinks(count, true)}<div class="qr-all"><span class="skeleton-fill skeleton-qr"></span></div></div>`
      : `<div class="pad">${skeletonLinks(count)}</div>`}<div class="hint">${skeletonBar("long")}</div>`;
    case "danger": return `<div class="card-head">${skeletonBar()}</div><div class="pad">${skeletonBar("long")}</div>
      <div class="btn-row">${skeletonBar("medium", "button")}</div>`;
    case "invites": return `<li>${skeletonBar("short", "pill")}${skeletonBar()}${skeletonBar("medium", "button")}</li>`
      .repeat(el.querySelectorAll("li:not(.skeleton-part)").length);
    case "server-select": return skeletonBar("full", "button") + skeletonBar("medium", "button");
    case "select": return skeletonBar("medium", "button");
    case "switch": return skeletonBar("full", "switch");
    case "time": return skeletonBar("short", "button").repeat(2);
    case "buttons": return skeletonBar("medium", "button").repeat(count);
    case "chips": return skeletonBar("short", "pill").repeat(count);
    case "code": return skeletonBar("long").repeat(count);
    default: return skeletonBar("long");
  }
}

function skeletonRegions(root = document, selector = "[data-skeleton]") {
  const finish = [...root.querySelectorAll(selector)].map((el) => {
    const [shape, count = 1] = el.dataset.skeleton.split(" ");
    return skeleton(el, skeletonMarkup(el, shape, Number(count)));
  });
  return () => finish.forEach((end) => end());
}

function pendingCard(el, html) {
  el.hidden = false;
  const finish = skeleton(el, html);
  return () => {
    finish();
    el.hidden = true;
  };
}

// Загрузка данных страницы, кнопка "Обновить", автообновление и строка состояния.
// page: { url (строка или функция), demo() -> Promise<data>, render(data, replace), init(rerender) }.
// Возвращает { state, reload }: reload() загружает данные заново, например после задачи

function startPage(page) {
  const state = { data: null, error: null, loading: false, replacing: false, rerender: false, timer: null, url: null, request: null };

  function renderAlert() {
    const el = $("#alert");
    if (!state.error && state.data?.status_error) {
      el.hidden = false;
      el.innerHTML = `${icon("crit")} Не удалось опросить узлы: ${esc(state.data.status_error)}`;
      return;
    }
    if (!state.error) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = state.data
      ? `${icon("crit")} Не удалось обновить данные: ${esc(state.error)}. Показано состояние на ${fmtTime(state.data.status_at)}.`
      : `${icon("crit")} Нет связи с панелью: ${esc(state.error)}`;
  }

  function renderStamp() {
    const d = state.data, el = $("#stamp");
    if (state.loading) { el.textContent = "Опрашиваю узлы..."; return; }
    if (!d) { el.textContent = "Нет данных"; return; }
    el.textContent = `Опрос узлов в ${fmtTime(d.status_at)} / ${d.probe_s.toFixed(1)} с` +
      (d.cached ? " / из кэша" : "") + (DEMO ? " / демо" : "");
  }

  async function load({ force = false, replace = false } = {}) {
    const url = typeof page.url === "function" ? page.url() : page.url;
    const changed = state.url !== url;
    if (state.loading && !changed && !replace && !force) return;
    state.request?.abort();
    const request = state.request = new AbortController();
    state.url = url;
    if (changed) state.data = null;
    if (!state.data) page.reset?.();
    state.error = null;
    state.loading = true;
    state.replacing = !state.data || force || replace;
    const finish = state.replacing ? skeletonRegions() : null;
    $("#refresh").setAttribute("aria-busy", "true");
    renderAlert();
    renderStamp();
    const active = () => request === state.request && (typeof page.url !== "function" || page.url() === url);
    let data;
    try {
      data = DEMO ? await page.demo() : await getJson(
        force ? `${url}${url.includes("?") ? "&" : "?"}force=1` : url, request.signal);
    } catch (e) {
      if (active()) state.error = e.message || String(e);
    } finally {
      finish?.();
      if (!active()) return;
      state.loading = false;
      state.replacing = false;
      $("#refresh").removeAttribute("aria-busy");
      if (data) {
        state.data = data;
        renderMigrate(data.migrate);
        page.render(data, changed || force || replace);
      } else if (state.data && state.rerender) {
        page.render(state.data);
      }
      state.rerender = false;
      if (!state.data && page.empty) page.empty();
      renderAlert();
      renderStamp();
      page.status?.(state);
    }
  }

  function schedule() {
    clearInterval(state.timer);
    const sec = Number($("#auto").value);
    if (sec > 0) state.timer = setInterval(() => { if (!document.hidden) load(); }, sec * 1000);
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("#auto").value = prefs.get("auto", "60");
    $("#refresh").addEventListener("click", () => load({ force: true }));
    $("#auto").addEventListener("change", () => { prefs.set("auto", $("#auto").value); schedule(); });
    if (page.init) page.init(() => {
      if (state.replacing) state.rerender = true;
      else if (state.data) page.render(state.data);
    });
    load();
    schedule();
  });

  return { state, reload: (options = {}) => load({ replace: true, ...options }) };
}
