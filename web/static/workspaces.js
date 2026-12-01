"use strict";

// Общие рабочие разделы. Все изменения проходят авторизацию, CSRF и Jobs сервера.
const workspace = { data: null, jobs: [], filter: "all", busy: false, dialog: null, loading: false, ready: false };
const operationsPage = location.pathname.endsWith("operations.html");
function jobStatus(j) { return badge(...(JOB_STATES[j.state] || JOB_STATES.error)); }
function closeWorkspaceDialog() { workspace.dialog?.close(); }
function workspaceDialog(title, content) {
  if (workspace.dialog) return null;
  const previous = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "p-dialog p-dialogWide";
  dialog.setAttribute("aria-labelledby", "workspace-dialog-title");
  dialog.innerHTML = `<div class="p-dialogShell"><div class="p-dialogHead"><h2 id="workspace-dialog-title">${esc(title)}</h2><button type="button" class="p-iconButton" data-close aria-label="Закрыть окно">${panelIcon("X")}</button></div>${content}</div>`;
  document.body.append(dialog); workspace.dialog = dialog;
  dialog.querySelector("[data-close]").addEventListener("click", closeWorkspaceDialog);
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { if (dialog.dataset.job) history.replaceState(null, "", location.pathname + location.search); workspace.dialog = null; dialog.remove(); if (previous?.isConnected) previous.focus(); }, { once: true });
  dialog.showModal();
  return dialog;
}
function selectedJob() { return new URLSearchParams(location.hash.slice(1)).get("job"); }
function openJob(id) {
  const j = workspace.jobs.find(j => j.id === id);
  if (!j) return;
  const dialog = workspaceDialog(j.title, `<div class="p-dialogBody"><div class="p-jobDetail"><div><span>Вид операции</span><strong>${esc(j.kind || "Операция панели")}</strong></div><span id="operation-state">${jobStatus(j)}</span></div><p class="p-bodyText">${DEMO ? "Демонстрационный журнал. Реальные серверы не изменялись." : "Журнал хранится в памяти панели. Частичная ошибка не означает успешное завершение всех шагов."}</p><pre id="operation-log" class="p-log" role="log" aria-label="Журнал операции"></pre></div>`);
  if (dialog) { dialog.dataset.job = id; dialog.querySelector("pre").textContent = j.log.join("\n"); }
}
function renderOperations() {
  const jobs = workspace.jobs.filter(j => workspace.filter === "all" || workspace.filter === "error" && ["error", "warn"].includes(j.state) || j.state === workspace.filter);
  $("#operations-count").textContent = workspace.jobs.length;
  $("#operation-list").innerHTML = jobs.length ? jobs.map(j => `<button class="p-jobRow" type="button" data-job="${esc(j.id)}"><span class="p-jobTime">${esc(fmtTime(j.started))}</span><span><strong>${esc(j.title)}</strong><small>${esc(j.kind || "Операция панели")}</small></span>${jobStatus(j)}${panelIcon("ChevronRight")}</button>`).join("") : '<div class="p-empty"><h3>Таких операций пока нет</h3><p>Выберите другой фильтр. История очищается при перезапуске панели.</p></div>';
  const dialog = workspace.dialog;
  if (dialog?.dataset.job) {
    const j = workspace.jobs.find(j => j.id === dialog.dataset.job);
    if (j) { dialog.querySelector("#operation-state").innerHTML = jobStatus(j); dialog.querySelector("pre").textContent = j.log.join("\n"); }
  } else if (selectedJob()) openJob(selectedJob());
}
function renderRelays(d) {
  workspace.data = d;
  workspace.busy = workspace.jobs.some(j => j.state === "running") || !!d.busy || !!d.status_error || !d.status_at || Date.now() / 1000 - d.status_at > 600;
  const migrating = d.migrate?.role === "source";
  $("#new-relay").disabled = workspace.busy || migrating;
  $("#relay-list").innerHTML = d.relays.length ? d.relays.map((r, i) => `<div class="p-relayRow"><div class="p-routePath"><span>Клиент</span>${panelIcon("ArrowRight")}<a href="${nodeHref(r.via)}">${esc(r.via)}<small>Промежуточный</small></a>${panelIcon("ArrowRight")}<a href="${nodeHref(r.node)}">${esc(r.node)}<small>Целевой VPN-узел</small></a><span><small>${esc([r.hy2 && `HY2 ${r.hy2}`, r.awg && `AWG ${r.awg}`].filter(Boolean).join(" / "))}</small></span></div><button class="p-iconButton" type="button" data-delete-relay="${i}" aria-label="Удалить маршрут ${esc(r.node)} через ${esc(r.via)}"${workspace.busy || migrating ? " disabled" : ""}>${panelIcon("Trash2")}</button></div>`).join("") : '<div class="p-empty"><h3>Ретрансляторов нет</h3><p>Добавьте маршрут между двумя разными удалёнными VPN-узлами.</p></div>';
}
async function runRelay(body) {
  workspace.busy = true;
  if (DEMO) {
    const relays = workspace.data.relays;
    if (body.action === "add") relays.push({ node: body.node, via: body.via, label: `${body.node} через ${body.via}`, hy2: "Демонстрация", awg: "" });
    else workspace.data.relays = relays.filter(r => r.node !== body.node || r.via !== body.via);
    workspace.busy = false; renderRelays(workspace.data); toast("Демо-маршрут изменён только в этой вкладке"); return;
  }
  try { const result = await postJson("api/relays", body); location.href = `operations.html#job=${encodeURIComponent(result.job)}`; }
  catch(e) { toast(e.message); workspace.busy = false; await loadWorkspace(); }
}
function newRelay() {
  if (workspace.busy || !workspace.data || workspace.data.migrate?.role === "source") return;
  const nodes = workspace.data.nodes.filter(n => !n.controller && n.reachable && /^[A-Za-z0-9_-]{1,40}$/.test(n.name));
  const options = nodes.map(n => `<option value="${esc(n.name)}">${esc(n.name)}</option>`).join("");
  const dialog = workspaceDialog("Новый маршрут", `<form id="relay-form"><div class="p-dialogBody"><p class="p-bodyText">Клиент ${panelIcon("ArrowRight", "ui-arrow")} промежуточный узел ${panelIcon("ArrowRight", "ui-arrow")} целевой VPN-узел. Цель должна иметь установленный Hysteria2. Управляющий сервер исключён.</p><label class="p-field">Целевой VPN-узел<select name="node" required>${options}</select></label><label class="p-field">Промежуточный узел<select name="via" required>${options}</select></label><p class="p-formError" id="relay-error" role="alert" hidden></p></div><div class="p-dialogFoot"><button class="p-primary" type="submit"${nodes.length < 2 ? " disabled" : ""}>Продолжить</button></div></form>`);
  if (!dialog) return;
  const form = dialog.querySelector("form");
  if (nodes.length > 1) form.elements.via.selectedIndex = 1;
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const node = form.elements.node.value, via = form.elements.via.value;
    const relays = workspace.data.relays;
    const seen = new Set(), pending = [node]; let cycle = false;
    while (pending.length) { const current = pending.pop(); if (current === via) { cycle = true; break; } if (!seen.has(current)) { seen.add(current); pending.push(...relays.filter(r => r.via === current).map(r => r.node)); } }
    const error = node === via ? "Цель и промежуточный узел должны различаться" : !nodes.find(n => n.name === node)?.hy2?.installed ? "На целевом узле нужен Hysteria2" : relays.some(r => r.node === node && r.via === via) ? "Такой маршрут уже существует" : cycle ? "Маршрут создаёт цикл" : "";
    dialog.querySelector("#relay-error").hidden = !error; dialog.querySelector("#relay-error").textContent = error;
    if (error) return;
    dialog.close();
    if (await confirmOperation({ title: "Создание ретранслятора", target: `${node} через ${via}`, description: "Будут изменены сетевые правила на промежуточном узле и пересобраны клиентские ссылки и ключи. При ошибке проверьте журнал операции." })) runRelay({ action: "add", node, via });
  });
}
async function loadWorkspace({ replace = false } = {}) {
  if (workspace.loading) return;
  workspace.loading = true;
  const finish = !workspace.ready || replace ? skeletonRegions() : null;
  $("#refresh").setAttribute("aria-busy", "true");
  try {
    workspace.jobs = DEMO ? demoJobs() : (await getJson("api/jobs")).jobs;
    const data = operationsPage ? null : DEMO ? workspace.data || await demoDashboard() : await getJson("api/dashboard");
    finish?.();
    if (operationsPage) renderOperations();
    else { renderMigrate(data.migrate); renderRelays(data); }
    workspace.ready = true;
    $("#alert").hidden = true;
    $("#stamp").textContent = `Обновлено ${new Date().toLocaleTimeString("ru-RU")}${DEMO ? " / демо" : ""}`;
  } catch(e) {
    $("#alert").textContent = `Не удалось загрузить данные: ${e.message}`; $("#alert").hidden = false;
    if (!operationsPage) {
      workspace.busy = true;
      $("#new-relay").disabled = true;
      document.querySelectorAll("[data-delete-relay]").forEach(button => { button.disabled = true; });
    }
  } finally { finish?.(); workspace.loading = false; $("#refresh").removeAttribute("aria-busy"); }
}
document.addEventListener("DOMContentLoaded", () => {
  $("#refresh").addEventListener("click", () => loadWorkspace({ replace: true }));
  $("#auto").value = prefs.get("auto", "60");
  let timer;
  const schedule = () => { clearInterval(timer); const seconds = Number($("#auto").value); if (seconds) timer = setInterval(() => { if (!document.hidden) loadWorkspace(); }, seconds * 1000); };
  $("#auto").addEventListener("change", schedule); schedule();
  if (operationsPage) {
    $("#job-filters").addEventListener("click", e => { const button = e.target.closest("[data-state]"); if (!button) return; workspace.filter = button.dataset.state; $("#job-filters").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b === button))); renderOperations(); });
    $("#operation-list").addEventListener("click", e => { const b = e.target.closest("[data-job]"); if (b) { history.replaceState(null, "", `#job=${encodeURIComponent(b.dataset.job)}`); openJob(b.dataset.job); } });
    window.addEventListener("hashchange", () => { closeWorkspaceDialog(); openJob(selectedJob()); });
    setInterval(() => { if (!document.hidden && workspace.jobs.some(j => j.state === "running")) loadWorkspace(); }, 1000);
  } else {
    $("#new-relay").addEventListener("click", newRelay);
    $("#relay-list").addEventListener("click", async e => { const b = e.target.closest("[data-delete-relay]"); if (!b || b.disabled) return; const r = workspace.data.relays[Number(b.dataset.deleteRelay)]; if (await confirmOperation({ title: "Удаление ретранслятора", target: `${r.node} через ${r.via}`, description: "Маршрут будет удалён, ссылки и ключи пересобраны. Прямые подключения к целевому узлу останутся отдельным способом.", destructive: true })) runRelay({ action: "del", node: r.node, via: r.via }); });
  }
  loadWorkspace();
});
