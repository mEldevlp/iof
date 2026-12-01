"use strict";

// Страница узла: состояние, Hysteria2, AmneziaWG, группы ссылок и ретрансляторы с этим узлом, действия.
// Данные: GET api/node?n=<имя>, действия: POST api/node (iof hy2 restart | install, node rename, node del + refresh).
// Кнопка "Терминал" открывает окно терминала на узел (term.js). Узел в адресе: node.html#n=<имя>

const nd = { data: null, running: false, saving: false, view: 0, tab: "services", note: null };

function demoNoteKey(name) {
  const original = Object.keys(demoState.renamed).find(key => demoState.renamed[key] === name);
  return "iof-web.demo-note." + (original || name);
}

function syncNote() {
  const field = $("#node-note");
  field.disabled = !nd.note || nd.note.saving || !!nd.data?.migrate;
  $("#node-note-save").disabled = field.disabled || field.value === nd.note.saved;
}

function renderNote(d) {
  if (!nd.note) {
    let value = d.note;
    if (DEMO) {
      try { value = sessionStorage.getItem(demoNoteKey(d.name)) || ""; }
      catch { value = ""; }
    }
    const available = typeof value === "string";
    $("#node-note").value = available ? value : "";
    nd.note = available ? { saved: value, saving: false } : null;
    formError(available ? "" : "Не удалось загрузить заметку.", "#node-note-error");
  }
  syncNote();
}

async function saveNote(event) {
  event.preventDefault();
  const note = nd.note, name = nd.data?.name;
  if (!note || !name || $("#node-note-save").disabled) return;
  const field = $("#node-note");
  let value = field.value;
  note.saving = true;
  $("#node-note-status").textContent = "";
  formError("", "#node-note-error");
  syncNote();
  try {
    if (DEMO) {
      if (!value.trim()) value = "";
      sessionStorage.setItem(demoNoteKey(name), value);
    } else {
      const result = await postJson("api/node/note", { name, note: value });
      value = result.note;
    }
    if (nd.note !== note) return;
    field.value = note.saved = value;
    $("#node-note-status").textContent = "Заметка сохранена";
  } catch (error) {
    if (nd.note === note) formError(error.message, "#node-note-error");
  } finally {
    note.saving = false;
    if (nd.note === note) syncNote();
  }
}

function renderNodeTab() {
  const known = !!nd.data?.conf || !!nd.data?.node?.dedicated;
  $("#node-tabs").hidden = !known;
  $("#node-body").hidden = !known || nd.tab !== "services";
  $("#node-more").hidden = !nd.data?.conf || nd.tab !== "connections";
  $("#node-history").hidden = !known || nd.tab !== "history";
  $("#danger").hidden = !nd.data?.conf || nd.tab !== "services";
  $("#node-tabs").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.nodeTab === nd.tab)));
  if (nd.tab === "history") loadNodeJobs();
}
async function loadNodeJobs() {
  const name = nodeName(), view = nd.view;
  const request = nd.jobsRequest = (nd.jobsRequest || 0) + 1;
  const el = $("#node-jobs"), finish = skeleton(el, skeletonMarkup(el, "operations", 2));
  try {
    const jobs = DEMO ? demoJobs() : (await getJson("api/jobs")).jobs;
    if (view !== nd.view || request !== nd.jobsRequest) return;
    finish();
    const list = jobs.filter(j => j.kind === `node:${name}`);
    $("#node-jobs").innerHTML = list.length ? list.map(j => `<a class="p-jobRow" href="operations.html${DEMO ? "?demo" : ""}#job=${encodeURIComponent(j.id)}"><span class="p-jobTime">${esc(fmtTime(j.started))}</span><span><strong>${esc(j.title)}</strong><small>${esc(name)}</small></span>${badge(...(JOB_STATES[j.state] || JOB_STATES.error))}</a>`).join("") : '<div class="p-empty"><h3>Операций пока нет</h3><p>Показаны задачи этого узла из памяти текущего процесса панели.</p></div>';
  } catch { if (view === nd.view && request === nd.jobsRequest) el.innerHTML = '<div class="p-empty"><p>Не удалось загрузить операции. Откройте вкладку ещё раз.</p></div>'; }
  finally { finish(); }
}

function nodeName() {
  const m = /^#n=(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : "";
}

const ACTIONS = {
  restart_hy2: {
    body: { action: "restart_hy2" },
    ask: (n) => `Перезапустить Hysteria2 на ${n}? Подключённые клиенты на пару секунд потеряют связь и переподключатся.`,
  },
  install_hy2: {
    body: { action: "install_hy2" },
    ask: (n) => `Установить Hysteria2 на ${n} по образцу этого сервера? Узел сразу попадёт во все группы ссылок.`,
  },
  reinstall_hy2: {
    body: { action: "install_hy2", force: true },
    ask: (n) => `Перезаписать конфиг Hysteria2 на ${n} по шаблону этого сервера? Старый сохранится рядом как бэкап, группы ссылок пересоберутся.`,
  },
  install_awg: {
    body: { action: "install_awg" },
    ask: (n) => `Настроить AmneziaWG 2.0 на ${n}? iof установит Docker, если его ещё нет.`,
  },
  delete: {
    body: { action: "delete" },
    ask: (n) => `Удалить узел ${n} из iof? Ссылки и ключи AmneziaWG пересоберутся без него. Сам сервер iof не тронет.`,
  },
};

const job = watchJob({
  kind: () => `node:${nodeName()}`,
  demoJobs: () => demoJobs(),
  all: false,
  render: renderJob,
  done: (j) => {
    const renamed = /^\$ iof node rename (\S+) (\S+)$/.exec(j.log[0] || "");
    if (j.state === "ok" && renamed && renamed[1] === nodeName()) location.hash = `n=${encodeURIComponent(renamed[2])}`;
    else pageApi.reload();
  },
});


// Отрисовка

function kv(rows) {
  return rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("");
}

// off: кнопка недоступна сама по себе (нет связи, нет шаблона), пока идёт задача - недоступны все
function actButton(act, label, off, cls = "") {
  return `<button class="btn${cls}" type="button" data-act="${act}"${off ? ' data-off="1"' : ""}>${esc(label)}</button>`;
}

function nodeSnapshotFresh(d) { return !!d.status_at && !d.status_error && Date.now() / 1000 - d.status_at <= 600; }

function syncButtons() {
  const unverified = nd.unverified || !nd.data || !nodeSnapshotFresh(nd.data);
  document.querySelectorAll("[data-act]").forEach((b) => { b.disabled = nd.running || unverified || b.dataset.off === "1"; });
  const locked = nd.running || nd.saving || unverified || !nd.data?.conf || migrating(nd.data);
  $("#rename-open").disabled = locked;
  $("#rename-record").disabled = locked;
  $("#rename-save").disabled = locked;
  $("#rename-name").disabled = locked;
}

function migrating(d) {
  return !!d.migrate && d.migrate.role === "source";
}

function renderHead(d) {
  const demo = DEMO ? "?demo" : "";
  const title = (d.node?.dedicated ? d.node.title : d.name) || "Узел";
  document.title = `${title} / Island of Freedom`;
  $("#node-title").textContent = title;
  $("#rename-open").hidden = !d.conf || migrating(d);
  $("#node-sub").innerHTML = `<a href="./${demo}">Обзор</a>` +
    (d.conf ? ` / ${esc(d.conf.title)} / <span class="mono">${esc(d.conf.addr)}</span>` : "") +
    (d.controller ? (d.conf ? " / " : " / ") + "Управляющий сервер" : "");
}

function renderHealth(d) {
  const el = $("#health"), n = d.node;
  const local = n?.dedicated || d.conf?.ssh === "local";
  if (!d.conf && !n?.dedicated) {
    el.className = "health";
    el.innerHTML = `${icon("none", "ico big-ico")}<div><h2>Узла ${esc(d.name || "")} нет в nodes.conf</h2>
      <p class="sub">Его удалили или ссылка неверная. Список узлов на <a href="./${DEMO ? "?demo" : ""}">Обзоре</a>.</p></div>`;
    return;
  }
  if (!nodeSnapshotFresh(d)) {
    el.className = "p-nodeHealth";
    el.innerHTML = `<div>${badge("none", "Нет свежих данных")}<h2>Текущее состояние узла неизвестно</h2><p>Снимок устарел или опрос завершился с ошибкой. Старые результаты не подтверждают, что службы сейчас работают. Изменяющие действия приостановлены.</p></div><button class="p-button" type="button" data-repeat-check>Повторить проверку</button>`;
    return;
  }
  if (d.status_error || !n || (local && !n.reachable)) {
    el.className = "health node-health crit";
    el.innerHTML = `${icon("crit", "ico big-ico")}<div><h2>Нет данных ${local ? "о сервере" : "об узле"}</h2>
      <p class="sub">${esc(d.status_error || n?.issues[0] || "узел не попал в опрос, обнови страницу")}</p></div>`;
    return;
  }
  if (!n.reachable) {
    const t = parseSsh(d.conf.ssh);
    el.className = "p-nodeHealth";
    el.innerHTML = `<div>${badge("crit", "Нет связи по SSH")}<h2>Состояние VPN-служб неизвестно</h2><p>Нет SSH не означает остановку VPN. iof не смог зайти на <code>${esc(d.conf.ssh)}</code> своим ключом. Проверить с управляющего сервера: <code>ssh -i /root/.ssh/iof_ed25519${t.port !== "22" ? ` -p ${esc(t.port)}` : ""} ${esc(t.target)}</code></p></div><button class="p-button" type="button" data-repeat-check>Повторить проверку</button>`;
    return;
  }
  const lvl = nodeLevel(n);
  const items = [...n.issues.map((t) => ["crit", t]), ...warnings(n).map((t) => ["warn", t])];
  el.className = "p-nodeHealth";
  el.innerHTML = `<div>${badge(lvl, items[0]?.[1] || (n.dedicated ? "Управление доступно" : "Службы работают"))}<h2>${n.dedicated ? "Управляющий сервер" : lvl === "good" ? "Службы работают / SSH доступен" : "SSH доступен / проверьте состояние служб"}</h2><p>${items.length ? esc(items.map(([, text]) => text).join(" / ")) + ". " : ""}Состояние получено по опросу служб, а не проверкой клиентского подключения.</p></div><button class="p-button" type="button" data-repeat-check>${panelIcon("RefreshCw")}Повторить проверку</button>`;
}

// root@203.0.113.5:2222 -> { target: "root@203.0.113.5", port: "2222" }
function parseSsh(ssh) {
  const m = /^(.+?)(?::(\d+))?$/.exec(ssh || "");
  return { target: m ? m[1] : ssh, port: (m && m[2]) || "22" };
}

function renderHy2(d) {
  const n = d.node, up = !!n && n.reachable && nodeSnapshotFresh(d);
  const h = up ? n.hy2 : null;
  let rows;
  if (!up) rows = [["Состояние", '<span class="muted">нет данных</span>']];
  else if (!h.installed) rows = [["Состояние", '<span class="muted">не установлена</span>']];
  else rows = [["Состояние", hy2Cell(n, false)], ["Порт", `UDP ${esc(h.port)}`],
    ["Смена портов", h.range ? `UDP ${esc(h.range)} ${panelIcon("ArrowRight", "ui-arrow")} ${esc(h.port)}` : '<span class="muted">нет</span>'],
    ["Доступ", esc(hy2Access(h)) || "-"], ["Версия", esc(h.version) || "-"]];
  $("#hy2").innerHTML = kv(rows);
  $("#hy2-summary").textContent = h?.installed ? [h.version, `UDP ${h.port}`].filter(Boolean).join(" / ") : "Протокол на этом узле";
  $("#hy2-status").innerHTML = up ? hy2Cell(n, false) : badge("none", "Нет данных");

  if (!d.conf || (d.controller && !h?.installed)) {
    $("#hy2-actions").replaceChildren();
    $("#hy2-advanced").replaceChildren();
    return;
  }
  const noTpl = !d.hy2_template, mig = migrating(d);
  const btns = h && h.installed
    ? [actButton("restart_hy2", "Перезапустить", !up)]
    : [actButton("install_hy2", "Установить Hysteria2", !up || noTpl || mig, " primary")];
  const hint = up && noTpl ? '<p class="hint">Ставить не по чему: на этом сервере нет шаблона /etc/hysteria/config.yaml</p>'
    : up && mig ? '<p class="hint">Идёт перенос управления, установка здесь заблокирована</p>' : "";
  $("#hy2-actions").innerHTML = btns.join("") + hint;
  $("#hy2-advanced").innerHTML = h?.installed ? actButton("reinstall_hy2", "Переустановить по шаблону", !up || noTpl || mig) : "";
}

function renderAwg(d) {
  const n = d.node, up = !!n && n.reachable && nodeSnapshotFresh(d);
  const a = up ? n.awg : null;
  let rows;
  if (!up) rows = [["Состояние", '<span class="muted">нет данных</span>']];
  else if (a.state === "none") rows = [["Состояние", '<span class="muted">не установлен</span>']];
  else if (a.state !== "running") rows = [["Состояние", badge("crit", "контейнер остановлен")]];
  else rows = [["Состояние", badge("good", "работает")], ["Порт", `UDP ${esc(a.port)}`],
    ["Клиенты", `${a.peers}`], ["Онлайн", `${a.online} <span class="muted">за 3 мин</span>`]];
  $("#awg").innerHTML = kv(rows);
  $("#awg-status").innerHTML = up ? a.state === "running" ? badge("good", "Работает") : a.state === "none" ? badge("none", "Не установлен") : badge("crit", "Остановлен") : badge("none", "Нет данных");
  const installed = !!a && a.state !== "none";
  $("#awg-clients").href = `awg.html${DEMO ? "?demo" : ""}`;
  $("#awg-clients").parentElement.hidden = !d.conf || (d.controller && !installed);
  $("#awg-port-label").hidden = d.controller || a?.state !== "none";
  $("#awg-actions").innerHTML = d.conf && a && a.state !== "running" && (!d.controller || installed)
    ? actButton("install_awg", a.state === "none" ? "Установить AmneziaWG 2.0" : "Проверить и запустить", migrating(d), " primary")
    : "";
}

function renderRes(d) {
  const n = d.node, c = d.conf, up = !!n && n.reachable && nodeSnapshotFresh(d);
  const local = n?.dedicated || c?.ssh === "local";
  const rows = c ? [
    ["Адрес", `<span class="mono">${esc(c.addr)}</span> <span class="muted">для клиентов</span>`],
  ] : [["Имя в системе", `<span class="mono">${esc(n.title)}</span>`]];
  rows.push(local ? ["Подключение", "Локально"] : ["SSH", `<span class="mono">${esc(c.ssh)}</span>`]);
  if (up) {
    rows.push(
      ["ЦП", `${n.cpu.pct}%`],
      ["Память", `${n.mem.pct}%`],
      ["Диск", `${n.disk.pct}%`],
      ["Работает", fmtUptime(n.uptime_s)],
    );
    if (!local) rows.push(["Отклик", `${fmtMs(n.ms)} <span class="muted">вход по SSH и сбор данных</span>`]);
  }
  $("#res").innerHTML = kv(rows);
  applyWidths($("#res"));
}

function renderGroups(d) {
  const demo = DEMO ? "?demo" : "";
  const g = d.hy2_groups;
  const installed = d.node && d.node.reachable && d.node.hy2.installed;
  const missing = g.filter((x) => !x.has_link);
  $("#groups-count").textContent = g.length || "";
  $("#groups").innerHTML = g.length ? g.map((x) => `<a class="item item-link" href="hy2.html${demo}#g=${encodeURIComponent(x.name)}">
      <div class="item-head"><span class="item-title">${esc(x.label)}</span>
        <span class="item-meta">${x.has_link ? badge("good", "есть ссылка") : installed ? badge("warn", "нет ссылки") : '<span class="muted">нет ссылки</span>'}</span></div>
    </a>`).join("") + (installed && missing.length
    ? `<p class="hint">Новые ссылки появятся после пересборки групп на странице <a href="hy2.html${demo}">Hysteria2</a></p>` : "")
    : emptyList("Групп ссылок пока нет", 'sudo iof hy2 add "Подпись"');
}

function renderRelays(d) {
  const r = d.relays;
  $("#relays-count").textContent = r.length || "";
  const route = (proto, from, to) => from
    ? `<span class="proto">${proto}</span><span class="path">${esc(from)}${panelIcon("ArrowRight", "ui-arrow")}${esc(to || "?")}</span>` : "";
  $("#relays").innerHTML = r.length ? r.map((x) => `<div class="item">
      <div class="item-head"><span class="item-title">${esc(x.label)}</span>
        <span class="item-meta">${x.node === d.name ? "узел за ретранслятором" : "ретранслятор"}</span></div>
      <div class="route">${route("HY2", x.hy2, x.hy2_target)}${route("AWG", x.awg, x.awg_target)}</div>
    </div>`).join("") : emptyList("Узел не участвует в ретрансляторах");
}

function renderDanger(d) {
  const used = d.relays[0];
  const notes = [];
  if (used) notes.push(`Сначала убери ретранслятор: <code>sudo iof relay del ${esc(used.node)} ${esc(used.via)}</code>`);
  if (migrating(d)) notes.push("Идёт перенос управления, удалять узлы здесь нельзя.");
  if (!used && d.conf.ssh === "local") {
    notes.push("Это сам управляющий сервер. После удаления он перестанет быть VPN-узлом в iof, но управлять остальными продолжит.");
  }
  $("#delete-note").hidden = !notes.length;
  $("#delete-note").innerHTML = notes.length ? `${icon("warn")}<div>${notes.join(" ")}</div>` : "";
  $("#delete").dataset.off = used || migrating(d) ? "1" : "";
}

function render(d) {
  nd.data = d;
  renderHead(d);
  renderHealth(d);
  const known = !!d.conf || !!d.node?.dedicated;
  $("#node-body").hidden = !known;
  $("#term-open").hidden = !known;
  $("#node-more").hidden = !d.conf;
  $("#danger").hidden = !d.conf;
  if (known) {
    renderHy2(d);
    renderAwg(d);
    renderRes(d);
    renderNote(d);
  }
  if (d.conf) {
    renderGroups(d);
    renderRelays(d);
    renderDanger(d);
  }
  $("#vpn-services").hidden = !!d.node?.dedicated;
  renderNodeTab();
  if (d.controller) renderPanelShell({ controllerName: d.node?.dedicated ? d.node.title : d.name });
  syncButtons();
}


// Действия

function closeRename(focus = false) {
  $("#rename-form").hidden = true;
  $("#node-heading").hidden = false;
  $("#rename-open").setAttribute("aria-expanded", "false");
  if (focus) $("#rename-open").focus();
}

async function renameNode(e) {
  e.preventDefault();
  if (nd.running || nd.saving || !nd.data?.conf || migrating(nd.data)) return;
  const name = nd.data.name, newName = $("#rename-name").value.trim();
  formError("", "#rename-error");
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(newName) || [".", "..", "all"].includes(newName)) {
    formError("Укажи имя до 40 знаков: латиница, цифры, точка, дефис, подчёркивание. Имена ., .. и all запрещены.", "#rename-error");
    return;
  }
  if (name === newName) { closeRename(true); return; }
  nd.saving = true;
  const view = nd.view;
  syncButtons();
  try {
    const body = { action: "rename", name, new_name: newName };
    const id = DEMO ? demoNodeJob(body) : (await postJson("api/node", body)).job;
    if (view !== nd.view || name !== nodeName()) return;
    closeRename();
    job.start(id);
  } catch (err) {
    if (view === nd.view && name === nodeName()) formError(err.message, "#rename-error");
  } finally {
    if (view === nd.view) {
      nd.saving = false;
      syncButtons();
    }
  }
}

async function act(key) {
  const a = ACTIONS[key], name = nd.data.name;
  const view = nd.view;
  formError("", "#action-error");
  const body = { ...a.body, name };
  if (key === "install_awg" && !$("#awg-port-label").hidden) {
    const input = $("#awg-port");
    if (!input.reportValidity()) return;
    if (input.value) body.port = input.valueAsNumber;
  }
  if (!await confirmOperation({ title: key === "delete" ? "Удалить узел из управления" : key === "restart_hy2" ? "Перезапуск Hysteria2" : "Установка протокола", target: name, description: a.ask(name), phrase: key === "delete" || key === "reinstall_hy2" ? name : undefined, destructive: key === "delete" || key === "reinstall_hy2" })) return;
  if (view !== nd.view || name !== nodeName() || nd.running || nd.unverified || !nodeSnapshotFresh(nd.data)) return;
  try {
    const id = DEMO ? demoNodeJob(body) : (await postJson("api/node", body)).job;
    if (view !== nd.view || name !== nodeName()) return;
    job.start(id);
    $("#job").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "nearest" });
  } catch (e) {
    if (view === nd.view && name === nodeName()) formError(e.message, "#action-error");
  }
}

// Итог по первой строке лога: какая команда шла
function renderJob(j) {
  const lvl = renderJobCard(j);
  nd.running = !!j && j.state === "running";
  syncButtons();
  if (!j) return;
  $("#job-hide").hidden = nd.running;
  const first = j.log[0] || "";
  const reason = failReason(j.log);
  const why = reason ? `: <b>${esc(reason)}</b>` : ", причина в логе";
  const demo = DEMO ? "?demo" : "";
  const results = first.startsWith("$ iof node del") ? {
    ok: `${icon("good")}<div>Узел удалён, ссылки и ключи пересобраны без него. <a href="./${demo}">К обзору</a></div>`,
    warn: `${icon("warn")}<div>Узел удалён, но часть групп не пересобралась, подробности в логе. Повторить: <code>sudo iof refresh</code></div>`,
    error: j.log.includes("$ iof refresh")
      ? `${icon("crit")}<div>Узел удалён, но пересборка прервалась${why}. Повторить: <code>sudo iof refresh</code></div>`
      : `${icon("crit")}<div>Узел не удалён${why}</div>`,
  } : first.startsWith("$ iof node rename") ? {
    ok: `${icon("good")}<div>Имя сервера изменено.</div>`,
    error: `${icon("crit")}<div>Не удалось переименовать сервер${why}</div>`,
  } : first.startsWith("$ iof hy2 install") ? {
    ok: `${icon("good")}<div>Hysteria2 установлена, узел добавлен в группы ссылок.</div>`,
    warn: `${icon("warn")}<div>Установить не удалось${why}. Подробности в логе, повторить можно той же кнопкой.</div>`,
    error: `${icon("crit")}<div>Установка прервалась${why}</div>`,
  } : first.startsWith("$ iof awg install") ? {
    ok: `${icon("good")}<div>AmneziaWG работает. <a href="awg.html${demo}">Открыть клиентов и ключи</a></div>`,
    warn: `${icon("warn")}<div>Часть операций завершилась с ошибками. Подробности в логе.</div>`,
    error: `${icon("crit")}<div>Не удалось настроить AmneziaWG${why}</div>`,
  } : {
    ok: `${icon("good")}<div>Hysteria2 перезапущена и работает.</div>`,
    error: `${icon("crit")}<div>Не удалось перезапустить${why}</div>`,
  };
  jobResult(lvl, results[j.state]);
}

const pageApi = startPage({
  url: () => `api/node?n=${encodeURIComponent(nodeName())}`,
  demo: () => demoNode(nodeName()),
  reset() {
    nd.view++;
    nd.data = null;
    nd.note = null;
    $("#node-note").value = "";
    $("#node-note-status").textContent = "";
    formError("", "#node-note-error");
    syncNote();
    nd.running = nd.saving = false;
    $("#node-title").textContent = nodeName() || "Узел";
    $("#node-sub").innerHTML = `<a href="./${DEMO ? "?demo" : ""}">Обзор</a>`;
    $("#rename-open").hidden = $("#term-open").hidden = true;
    $("#awg-port-label").hidden = $("#awg-clients").parentElement.hidden = true;
    for (const id of ["health", "node-body", "node-more", "danger"]) $(`#${id}`).hidden = false;
  },
  empty() {
    for (const id of ["health", "node-body", "node-more", "danger"]) $(`#${id}`).hidden = true;
  },
  init() {
    $("#node-note-form").addEventListener("submit", saveNote);
    $("#node-note").addEventListener("input", () => {
      $("#node-note-status").textContent = "";
      formError("", "#node-note-error");
      syncNote();
    });
    // Другой узел в адресе: другие данные и свои задачи, терминал прошлого узла закрывается
    window.addEventListener("hashchange", () => {
      closeRename();
      Term.close();
      formError("", "#action-error");
      pageApi.reload();
      job.reset();
    });
    $("#rename-open").addEventListener("click", () => {
      $("#rename-name").value = nd.data.name;
      formError("", "#rename-error");
      $("#node-heading").hidden = true;
      $("#rename-form").hidden = false;
      $("#rename-open").setAttribute("aria-expanded", "true");
      $("#rename-name").focus();
      $("#rename-name").select();
    });
    $("#rename-record").addEventListener("click", () => { $("#rename-open").click(); $("#rename-form").scrollIntoView({ block: "nearest" }); });
    $("#node-tabs").addEventListener("click", e => { const b = e.target.closest("[data-node-tab]"); if (b) { nd.tab = b.dataset.nodeTab; renderNodeTab(); } });
    $("#rename-form").addEventListener("submit", renameNode);
    $("#rename-form").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeRename(true); } });
    $("#rename-cancel").addEventListener("click", () => closeRename(true));
    $("#term-open").addEventListener("click", () => {
      const d = nd.data;
      if (d?.conf || d?.node?.dedicated) Term.open({ name: d.name, ssh: d.conf?.ssh || "local", enabled: !!d.terminal });
    });
    document.querySelector("main").addEventListener("click", (e) => {
      const repeat = e.target.closest("[data-repeat-check]");
      if (repeat) { repeat.disabled = true; pageApi.reload({ force: true }).finally(() => { if (repeat.isConnected) repeat.disabled = false; }); return; }
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) act(b.dataset.act);
    });
    $("#job-hide").addEventListener("click", () => job.hide());
    job.poll();
  },
  status(state) { nd.unverified = !!state.error; syncButtons(); },
  render,
});
