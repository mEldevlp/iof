"use strict";

// Сеть: реальные снимки API, отдельные причины проблем и выбор только VPN-узлов.
const countryNames = new Intl.DisplayNames("ru", { type: "region", fallback: "none" });
let nodeCountries = {}, countriesTimer, countriesLoading = false, lastOverview;
const selection = new Set();
let nodeFilter = prefs.get("onlybad", "0") === "1" ? "issues" : "all";
let visibleNodes = [];
function countryCode(n) { const code = (DEMO ? n.country : nodeCountries[n.addr]) || ""; return typeof code === "string" && /^[A-Z]{2}$/.test(code) && code !== "ZZ" ? code : ""; }
function countryName(n) { const code = countryCode(n); return code && countryNames.of(code) || (n.controller ? "Управляющий сервер" : n.title || "Страна не определена"); }
async function loadNodeCountries() {
  if (countriesLoading || !lastOverview) return;
  clearTimeout(countriesTimer); countriesLoading = true;
  let pending = false;
  try { const result = await getJson("api/nodes/countries"); pending = result.pending; nodeCountries = result.countries || {}; }
  catch { /* Геоданные не влияют на достоверность состояния VPN. */ }
  finally { countriesLoading = false; if (lastOverview) renderNodes(lastOverview); if (pending) countriesTimer = setTimeout(loadNodeCountries, 1500); }
}
function netHealth(n) {
  if (!n.reachable) return { level: "crit", label: "Нет связи по SSH", detail: "Состояние VPN-служб неизвестно. Нет SSH не означает, что VPN недоступен клиентам." };
  if (n.hy2?.installed && (n.hy2.state !== "active" || !n.hy2.udp)) return { level: "crit", label: "Hysteria2 не работает", detail: "SSH доступен. Проверьте состояние службы перед перезапуском." };
  if (n.awg?.state === "stopped") return { level: "crit", label: "AmneziaWG остановлен", detail: "SSH доступен. Контейнер не работает; проверьте его на странице узла." };
  const notes = [...(n.issues || []), ...warnings(n)];
  if (notes.length) return { level: nodeLevel(n), label: notes[0], detail: notes.join(" / ") };
  const installed = n.hy2?.installed || n.awg?.state !== "none";
  return { level: "good", label: n.dedicated ? "Управление доступно" : installed ? "Службы работают" : "VPN не установлен", detail: "По последнему опросу служб" };
}
function serviceLine(n, protocol) {
  let level = "none", text = "Нет данных";
  if (n.reachable) {
    const installed = protocol === "hy2" ? n.hy2.installed : n.awg.state !== "none";
    const active = protocol === "hy2" ? n.hy2.state === "active" && n.hy2.udp : n.awg.state === "running";
    text = !installed ? "Не установлена" : active ? "Работает" : "Остановлена";
    level = !installed ? "none" : active ? "good" : "crit";
  }
  return `<div class="p-serviceLine"><span>${protocol === "hy2" ? "HY2" : "AWG"}</span>${badge(level, text)}</div>`;
}
function renderKpis(d) {
  const vpn = d.nodes.filter(n => !n.dedicated), controllers = d.nodes.filter(n => n.controller);
  const issues = d.nodes.filter(n => netHealth(n).level !== "good");
  const active = vpn.filter(n => n.reachable && n.hy2.installed && n.hy2.state === "active" && n.hy2.udp).length;
  const unknown = vpn.filter(n => !n.reachable).length, failed = !!d.status_error;
  $("#kpis").innerHTML = `<div><span>VPN-узлы</span><strong>${failed ? "-" : vpn.length}<small>${controllers.some(n => n.dedicated) ? "+ 1 управляющий" : "включая зарегистрированный управляющий"}</small></strong></div>
    <div><span>Требуют внимания</span><strong>${failed ? "-" : issues.length}<small>${failed ? "Опрос не завершён" : "По последнему снимку"}</small></strong></div>
    <div><span>Hysteria2 работает</span><strong>${failed ? "-" : active}<small>из ${vpn.length} / ${unknown} без данных</small></strong></div>
    <div><span>Опрос</span><strong class="p-smallValue">${d.status_at ? esc(fmtTime(d.status_at)) : "Нет данных"}<small>${DEMO ? "Демонстрационные данные" : d.cached ? "Снимок из кэша" : "Состояние служб на узлах"}</small></strong></div>`;
  $("#attention").hidden = !issues.length || failed;
  $("#attention-count").textContent = issues.length;
  $("#incidents").innerHTML = issues.map(n => { const h = netHealth(n); return `<article class="p-incident">${icon(h.level)}<div><span class="p-eyebrow">${esc(countryName(n))} / ${esc(n.dedicated ? n.title : n.name)}</span><h3>${esc(h.label)}</h3><p>${esc(h.detail)}</p><a class="p-textButton" href="${nodeHref(n.name)}">Разобраться ${panelIcon("ArrowRight")}</a></div></article>`; }).join("");
  $("#snapshot").textContent = `${DEMO ? "Демо-снимок" : "Последний снимок"} / ${d.status_at ? fmtTime(d.status_at) : "нет данных"}`;
  $("#controller-description").textContent = controllers.some(n => n.dedicated) ? "Управляющий сервер не участвует в VPN-трафике" : "Клиенты подключаются к VPN-узлам напрямую";
  const controller = controllers[0];
  $("#controller-note").innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2" y="3" width="20" height="6" rx="2"/><rect x="2" y="15" width="20" height="6" rx="2"/></svg><h2>${controller?.dedicated ? "Отдельный управляющий сервер" : "Управление сетью"}</h2><p>Хранит настройки и обращается к узлам по SSH. Клиенты подключаются к VPN-узлам напрямую.${controller && !controller.dedicated ? " Этот сервер также зарегистрирован как VPN-узел." : ""}</p>${controller ? `<a class="p-textButton" href="${nodeHref(controller.name)}">Открыть ${esc(controller.dedicated ? controller.title : controller.name)} ${panelIcon("ArrowRight")}</a>` : ""}`;
  renderPanelShell({ controllerName: controller?.dedicated ? controller.title : controller?.name });
}
function nodeRow(n) {
  const h = netHealth(n), name = n.dedicated ? n.title : n.name;
  const code = n.controller ? panelIcon("server") : esc(countryCode(n) || "-");
  const resources = n.reachable ? `${n.cpu.pct}% / ${n.mem.pct}% / ${n.disk.pct}%` : "- / - / -";
  return `<tr${n.controller ? ' class="p-controllerRow"' : ""}><td class="p-pickCol"><input type="checkbox" data-pick="${esc(n.name)}" aria-label="Выбрать ${esc(name)}"${n.controller ? " disabled" : ""}${selection.has(n.name) ? " checked" : ""}></td>
    <td class="p-nodeNameCell"><div class="p-nodeIdentity"><span class="p-countryCode${n.controller ? " p-controllerCode" : ""}">${code}</span><div><a class="p-nodeLink" href="${nodeHref(n.name)}">${esc(name)}</a><small>${esc(countryName(n))}</small>${n.addr ? `<button class="p-copyAddress" type="button" data-copy-address="${esc(n.addr)}" aria-label="Скопировать адрес ${esc(n.addr)}" title="Скопировать адрес"><code>${esc(n.addr)}</code>${panelIcon("Copy")}</button>` : '<code>Локально</code>'}</div></div></td>
    <td data-label="Состояние">${badge(h.level, h.label)}<small class="p-cellSub">${!n.reachable ? "VPN-состояние неизвестно" : n.dedicated ? "Управляющий / только панель" : "По последнему опросу"}</small></td>
    <td data-label="VPN-службы">${serviceLine(n, "hy2")}${serviceLine(n, "awg")}</td>
    <td class="p-resourceCol" data-label="ЦП / ОЗУ / Диск"><span class="p-resourcesText">${resources}</span><small class="p-cellSub">${n.reachable ? `Работает ${fmtUptime(n.uptime_s)}` : "Нет свежих данных"}</small></td>
    <td class="p-responseCol" data-label="Опрос SSH"><code>${n.reachable && !n.local ? fmtMs(n.ms) : "-"}</code></td></tr>`;
}
function renderSelection() {
  $("#selection").hidden = !selection.size;
  $("#selection-count").textContent = `Выбрано: ${selection.size}`;
  const selectable = visibleNodes.filter(n => !n.controller);
  $("#pick-all").checked = selectable.length > 0 && selectable.every(n => selection.has(n.name));
  $("#pick-all").indeterminate = selectable.some(n => selection.has(n.name)) && !$("#pick-all").checked;
  $("#pick-all").disabled = !selectable.length;
}
function renderNodes(d) {
  const q = $("#q").value.trim().toLowerCase();
  const names = new Set(d.nodes.filter(n => !n.controller).map(n => n.name));
  for (const name of selection) if (!names.has(name)) selection.delete(name);
  visibleNodes = d.nodes.filter(n => (nodeFilter === "all" || nodeFilter === "vpn" && !n.dedicated || nodeFilter === "issues" && netHealth(n).level !== "good") && (!q || [n.name, n.title, n.addr, countryName(n)].some(s => (s || "").toLowerCase().includes(q))));
  const sort = $("#node-sort").value;
  if (sort === "name") visibleNodes.sort((a,b) => a.name.localeCompare(b.name));
  if (sort === "issues") visibleNodes.sort((a,b) => Number(netHealth(b).level !== "good") - Number(netHealth(a).level !== "good"));
  $("#nodes-count").textContent = d.nodes.length;
  $("#nodes").innerHTML = visibleNodes.map(nodeRow).join("");
  $("#nodes-empty").hidden = !!visibleNodes.length; $(".p-nodeTable").hidden = !visibleNodes.length;
  $("#shown-count").textContent = `Показано ${visibleNodes.length} из ${d.nodes.length}`;
  $("#node-filters").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.filter === nodeFilter)));
  renderSelection();
}
let recentJobsLoaded = false, recentJobsLoading = false;
async function renderRecentJobs() {
  if (recentJobsLoading) return;
  recentJobsLoading = true;
  const list = $("#recent-jobs");
  const finish = !recentJobsLoaded ? skeleton(list, skeletonMarkup(list, "operations", 2)) : null;
  try {
    const jobs = DEMO ? demoJobs() : (await getJson("api/jobs")).jobs;
    finish?.();
    recentJobsLoaded = true;
    $("#recent-jobs").innerHTML = jobs.length ? jobs.slice(0,3).map(j => `<a class="p-jobRow" href="operations.html${DEMO ? "?demo" : ""}#job=${encodeURIComponent(j.id)}"><span class="p-jobTime">${esc(fmtTime(j.started))}</span><span><strong>${esc(j.title)}</strong><small>${esc(j.kind || "Операция панели")}</small></span>${badge(...(JOB_STATES[j.state] || JOB_STATES.error))}${panelIcon("chevron-right")}</a>`).join("") : '<div class="p-empty"><h3>Операций пока нет</h3><p>Здесь появятся действия текущего сеанса сервера панели.</p></div>';
  } catch { $("#recent-jobs").innerHTML = '<div class="p-empty"><p>Не удалось загрузить операции. Повторите обновление.</p></div>'; }
  finally { finish?.(); recentJobsLoading = false; }
}
async function checkNodes(names) {
  if (!names.length) return;
  $("#check-selected").disabled = $("#check-network").disabled = true;
  try {
    const id = DEMO ? demoRunJob("check", "Проверка состояния узлов", names.map(n => `${n}: проверка состояния (демо)`), "warn") : (await postJson("api/check", { nodes: names })).job;
    if (DEMO) { renderRecentJobs(); toast("Демо-проверка запущена. Реальные узлы не опрашиваются."); return; }
    location.href = `operations.html#job=${encodeURIComponent(id)}`;
  } catch(e) { toast(e.message); }
  finally { $("#check-selected").disabled = $("#check-network").disabled = false; }
}
const overview = startPage({
  url: "api/dashboard",
  demo: async () => {
    const d = await demoDashboard();
    if (["setup", "template-only", "setup-error"].includes(setupDemo)) { const local = setup.info?.local; d.nodes = local ? [{ ...d.nodes[0], ...local, country: null }] : [demoController()]; }
    return d;
  },
  init(rerender) {
    const actions = document.createElement("div"); actions.className = "p-headActions";
    actions.innerHTML = `<button id="check-network" class="btn" type="button">${panelIcon("refresh")}Проверить узлы</button><a class="btn primary" href="add.html${DEMO ? "?demo" : ""}">${panelIcon("plus")}Добавить сервер</a>`;
    ($(".console-page-head") || $(".p-pageHead") || $(".page-head")).appendChild(actions);
    $("#operations-link").href = `operations.html${DEMO ? "?demo" : ""}`;
    $("#q").addEventListener("input", rerender); $("#node-sort").addEventListener("change", rerender);
    $("#node-filters").addEventListener("click", e => { const b = e.target.closest("[data-filter]"); if (!b) return; nodeFilter = b.dataset.filter; selection.clear(); rerender(); });
    $("#show-issues").addEventListener("click", () => { nodeFilter = "issues"; selection.clear(); rerender(); $("#node-filters button[data-filter=issues]").focus(); });
    $("#reset-search").addEventListener("click", () => { $("#q").value = ""; nodeFilter = "all"; rerender(); });
    $("#nodes").addEventListener("click", async e => {
      const button = e.target.closest("[data-copy-address]");
      if (!button) return;
      const copied = await copyText(button.dataset.copyAddress);
      toast(copied ? "Адрес скопирован" : "Не удалось скопировать адрес");
      if (copied && button.isConnected) {
        button.classList.add("is-copied");
        button.querySelector("svg").outerHTML = panelIcon("Check");
        button.title = "Скопировано";
        setTimeout(() => {
          if (!button.isConnected) return;
          button.classList.remove("is-copied");
          button.querySelector("svg").outerHTML = panelIcon("Copy");
          button.title = "Скопировать адрес";
        }, 1800);
      }
    });
    $("#nodes").addEventListener("change", e => { const b = e.target.closest("[data-pick]"); if (!b || b.disabled) return; b.checked ? selection.add(b.dataset.pick) : selection.delete(b.dataset.pick); renderSelection(); });
    $("#pick-all").addEventListener("change", e => { visibleNodes.filter(n => !n.controller).forEach(n => e.target.checked ? selection.add(n.name) : selection.delete(n.name)); rerender(); });
    $("#clear-selection").addEventListener("click", () => { selection.clear(); rerender(); });
    $("#check-selected").addEventListener("click", () => checkNodes([...selection]));
    $("#check-network").addEventListener("click", () => checkNodes((lastOverview?.nodes || []).filter(n => !n.controller).map(n => n.name)));
  },
  render(d) { lastOverview = d; renderKpis(d); renderNodes(d); renderRecentJobs(); if (!DEMO) loadNodeCountries(); },
});

// Мастер загружается отдельно: отсутствие узлов или ошибка SSH не мешают первой настройке.
const setup = { info: null, touched: false, running: false, demoJob: null, request: null };
const setupDemo = new URLSearchParams(location.search).get("demo");
function demoSetupInfo() {
  const empty = ["setup", "template-only", "setup-error"].includes(setupDemo);
  return { template: !["setup", "nodes-no-template"].includes(setupDemo), nodes: empty ? 0 : 6,
    local: null, state: setupDemo === "template-only" ? { mode: "template-only", phase: "done" } : {}, busy: false, migrate: null };
}
function setupMode() {
  const only = $("#setup-mode").value === "template-only";
  $("#setup-local").hidden = only;
  $("#setup-local").disabled = only || setup.running;
}
async function loadSetup(replace = false) {
  if (setup.request && !replace) return;
  setup.request?.abort();
  const request = setup.request = new AbortController();
  const finish = !setup.info ? pendingCard($("#setup-pending"), `<div class="card-head">${skeletonBar()}</div>
    <div class="pad">${skeletonBar("long")}</div>`)
    : replace && !$("#setup").hidden ? skeleton($("#setup-note"), skeletonBar("long")) : null;
  try {
    const i = DEMO ? (setup.info || demoSetupInfo()) : await getJson("api/setup", request.signal);
    if (request !== setup.request) return;
    finish?.();
    setup.info = i;
    formError("", "#setup-load-error");
    renderMigrate(i.migrate);
    $("#setup").hidden = i.template && i.nodes > 0 && i.state.phase !== "installing";
    $("#setup-template").hidden = i.template;
    $("#setup-template").disabled = i.template || setup.running;
    if (!setup.touched) {
      $("#setup-mode").value = i.nodes || i.state.mode === "template-only" ? "template-only" : "local";
      const local = i.local || i.state;
      if (local.name) $("#setup-name").value = local.name;
      if (local.addr) $("#setup-addr").value = local.addr;
    }
    $("#setup-note span").textContent = i.template
      ? "Шаблон готов. Добавь удалённый сервер или выбери установку VPN здесь. Существующий шаблон не изменится."
      : "Создадим шаблон Hysteria2 со случайными паролями. Можно установить VPN здесь или оставить этот сервер только управляющим.";
    const blocked = setup.running || i.busy || (i.migrate && i.migrate.role === "source");
    $("#setup-submit").disabled = Boolean(blocked);
    $("#setup-mode").disabled = Boolean(blocked);
    setupMode();
  } catch (e) {
    if (request !== setup.request) return;
    finish?.();
    formError(`Не удалось загрузить состояние настройки: ${e.message}`, "#setup-load-error");
  } finally {
    if (request === setup.request) setup.request = null;
  }
}
const setupJob = watchJob({
  kind: "setup", demoJobs: () => setup.demoJob ? [setup.demoJob] : [],
  render(j) {
    const lvl = renderJobCard(j);
    setup.running = Boolean(j && j.state === "running");
    $("#setup-submit").disabled = setup.running || Boolean(setup.info && setup.info.busy);
    $("#setup-form").querySelectorAll("input, select").forEach((el) => { el.disabled = setup.running; });
    if (setup.info) { $("#setup-template").disabled = setup.running || setup.info.template; setupMode(); }
    if (j && j.state !== "running" && setup.completed !== j.id) {
      setup.completed = j.id;
      loadSetup(true); overview.reload();
    }
    if (j) jobResult(lvl, j.state === "ok"
      ? `${icon("good")}<div>Настройка завершена. <a href="hy2.html${DEMO ? "?demo" : ""}">Создать группу Hysteria2</a> / <a href="add.html${DEMO ? "?demo" : ""}">Добавить удалённый сервер</a></div>`
      : j.state === "error" ? `${icon("crit")}<div>Настройка прервалась. ${esc(failReason(j.log))} Исправь причину и повтори: созданные файлы и пароли сохранятся.</div>` : "");
  },
});
async function submitSetup(e) {
  e.preventDefault();
  formError("", "#setup-error");
  if (!setup.info || setup.running) return;
  const data = { mode: $("#setup-mode").value }, errors = {};
  if (data.mode === "local") {
    data.name = $("#setup-name").value.trim(); data.addr = $("#setup-addr").value.trim(); data.title = $("#setup-title").value.trim();
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(data.name) || [".", "..", "all"].includes(data.name)) errors["#setup-name"] = "неверное имя узла";
    if (!HOST_RE.test(data.addr) || data.addr.toLowerCase() === "localhost" || data.addr.startsWith("127.") || data.addr === "0.0.0.0") errors["#setup-addr"] = "нужен адрес для клиентов, не localhost";
    if (/[|\r\n\t]/.test(data.title)) errors["#setup-title"] = "без | и переводов строк";
  }
  if (!setup.info.template) {
    data.port = $("#setup-port").value.trim(); data.obfs = $("#setup-obfs").value;
    if (!/^\d{1,5}$/.test(data.port) || Number(data.port) < 1 || Number(data.port) > 65535) errors["#setup-port"] = "число от 1 до 65535";
  }
  showErrors(errors);
  if (Object.keys(errors).length) return;
  $("#setup-submit").disabled = true;
  try {
    let id;
    if (DEMO) {
      setup.demoJob = { id: "setup-demo", kind: "setup", title: "Первоначальная настройка", state: "running", log: ["Подготовка шаблона и узлов..."] };
      id = setup.demoJob.id;
      setTimeout(() => {
        const failed = setupDemo === "setup-error";
        setup.demoJob.state = failed ? "error" : "ok";
        setup.demoJob.log.push(failed ? "Ошибка: не удалось запустить службу (демо)" : "Готово. Создай группу Hysteria2 или добавь удалённый сервер.");
        if (!failed) Object.assign(setup.info, { template: true, nodes: data.mode === "local" ? 1 : 0,
          local: data.mode === "local" ? { name: data.name, addr: data.addr } : null, state: { mode: data.mode, phase: "done" } });
      }, 1800);
    } else id = (await postJson("api/setup", data)).job;
    setupJob.start(id);
  } catch (err) { formError(err.message, "#setup-error"); loadSetup(); }
}
document.addEventListener("DOMContentLoaded", () => {
  $("#setup-form").addEventListener("submit", submitSetup);
  $("#setup-form").addEventListener("input", () => { setup.touched = true; });
  $("#setup-mode").addEventListener("change", () => { setup.touched = true; setupMode(); });
  $("#refresh").addEventListener("click", () => loadSetup(true));
  loadSetup(); setupJob.poll();
  setInterval(() => { if (!document.hidden) loadSetup(); }, 15000);
});
