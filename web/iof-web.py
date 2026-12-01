#!/usr/bin/env python3
"""iof-web: веб-панель для iof (Island of Freedom).

Работает на управляющем сервере от root. Состояние узлов берёт из `iof api status`,
списки ретрансляторов, групп Hysteria2 и клиентов AWG читает из /root/iof напрямую.
Ссылки Hysteria2 и ключи vpn:// отдаёт на страницах соответствующих протоколов.
Меняет что-то только через команды iof (добавление сервера: iof node add, iof hy2/awg install;
клиенты: iof hy2/awg add | del | refresh; действия с узлом: iof hy2 restart, iof node del | rename;
обновление: iof update --release; перенос управляющего сервера: iof migrate; проверка безопасности:
iof audit run, она узлы только читает; проверка с ПК: iof audit probe), по одной задаче за раз,
с логом выполнения. Исключения — терминал на узел со страницы узла (ssh с ключом iof через
WebSocket, включается отдельно, IOF_WEB_TERMINAL=1) и страница «Телеграм бот», у которой свой ход
операции переноса. Скрипт проверки с ПК и его отчёт ходят по одноразовому билету вместо пароля
панели. Telegram-бот работает потоком в панели или отдельным процессом на узле по SSH. Данные страниц
бот берёт у панели (BotViews): тот же разбор, ссылки Hysteria2 — отдельным методом и только админу.
Действия бота (BotActions) — задачи в той же очереди с теми же шагами, что у кнопок панели.

Нужен только python3. Слушает на loopback: через SSH-туннель по HTTP или через
локальный обратный прокси с HTTPS по /admin/. Учётные данные хранятся в web-auth.json.

Запуск:  python3 iof-web.py [--listen 127.0.0.1:8088] [--iof /usr/local/bin/iof]
"""

import argparse
import base64
import fcntl
import hashlib
import hmac
import ipaddress
import json
import os
import pwd
import re
import secrets
import shlex
import shutil
import signal
import socket
import struct
import subprocess
import sys
import termios
import threading
import time
from http import HTTPStatus
from http.client import HTTPException
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import Request, urlopen

from iof_auth import Credentials, SESSION_TTL, atomic_write, password_ok
import iof_cron
import iof_status

# Telegram-бот: модуль рядом с панелью. Если он не загрузился, панель работает без бота
try:
    import iof_bot_host
    BOT_IMPORT_ERROR = None
except Exception as e:  # ошибка в модуле бота не должна ронять панель
    iof_bot_host = None
    BOT_IMPORT_ERROR = f"{type(e).__name__}: {e}"

STATIC_DIR = Path(__file__).resolve().parent / "static"

# Только эти файлы раздаются как статика, остальное 404
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/hy2.html": ("hy2.html", "text/html; charset=utf-8"),
    "/awg.html": ("awg.html", "text/html; charset=utf-8"),
    "/relays.html": ("relays.html", "text/html; charset=utf-8"),
    "/operations.html": ("operations.html", "text/html; charset=utf-8"),
    "/workspaces.js": ("workspaces.js", "text/javascript; charset=utf-8"),
    "/common.js": ("common.js", "text/javascript; charset=utf-8"),
    "/demo.js": ("demo.js", "text/javascript; charset=utf-8"),
    "/dashboard.js": ("dashboard.js", "text/javascript; charset=utf-8"),
    "/hy2.js": ("hy2.js", "text/javascript; charset=utf-8"),
    "/awg.js": ("awg.js", "text/javascript; charset=utf-8"),
    "/add.html": ("add.html", "text/html; charset=utf-8"),
    "/add.js": ("add.js", "text/javascript; charset=utf-8"),
    "/migrate.html": ("migrate.html", "text/html; charset=utf-8"),
    "/migrate.js": ("migrate.js", "text/javascript; charset=utf-8"),
    "/node.html": ("node.html", "text/html; charset=utf-8"),
    "/node.js": ("node.js", "text/javascript; charset=utf-8"),
    "/service.html": ("service.html", "text/html; charset=utf-8"),
    "/service.js": ("service.js", "text/javascript; charset=utf-8"),
    "/settings.html": ("settings.html", "text/html; charset=utf-8"),
    "/settings.js": ("settings.js", "text/javascript; charset=utf-8"),
    "/login.html": ("login.html", "text/html; charset=utf-8"),
    "/login.js": ("login.js", "text/javascript; charset=utf-8"),
    "/security.html": ("security.html", "text/html; charset=utf-8"),
    "/security.js": ("security.js", "text/javascript; charset=utf-8"),
    "/bot.html": ("bot.html", "text/html; charset=utf-8"),
    "/bot.js": ("bot.js", "text/javascript; charset=utf-8"),
    "/term.js": ("term.js", "text/javascript; charset=utf-8"),
    "/xterm.js": ("xterm.js", "text/javascript; charset=utf-8"),
    "/xterm-fit.js": ("xterm-fit.js", "text/javascript; charset=utf-8"),
    "/xterm.css": ("xterm.css", "text/css; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/favicon.svg": ("favicon.svg", "image/svg+xml"),
    "/logo-panel.svg": ("logo-panel.svg", "image/svg+xml"),
    "/hy2-light-logo.svg": ("hy2-light-logo.svg", "image/svg+xml"),
    "/hy2-dark-logo.svg": ("hy2-dark-logo.svg", "image/svg+xml"),
    "/amnezia-light-logo.svg": ("amnezia-light-logo.svg", "image/svg+xml"),
    "/amnezia-dark-logo.svg": ("amnezia-dark-logo.svg", "image/svg+xml"),
    "/tg-light-logo.svg": ("tg-light-logo.svg", "image/svg+xml"),
    "/tg-dark-logo.svg": ("tg-dark-logo.svg", "image/svg+xml"),
    "/TwemojiCountryFlags.woff2": ("TwemojiCountryFlags.woff2", "font/woff2"),
    "/status": ("status.html", "text/html; charset=utf-8"),
    "/status/assets/status.js": ("status.js", "text/javascript; charset=utf-8"),
}
STATUS_DATA = "/status/data.json"
STATUS_FILES = {"/status": STATIC_FILES["/status"],
                "/status/assets/status.js": STATIC_FILES["/status/assets/status.js"],
                **{"/status/assets" + path: STATIC_FILES[path]
                   for path in ("/app.css", "/common.js", "/favicon.svg", "/logo-panel.svg")}}
STATUS_ROUTES = STATUS_FILES.keys() | {STATUS_DATA}

# Логи ночного обслуживания: запуск с управляющего сервера и сама работа на этом сервере как узле
NIGHTLY_RUN_LOG = Path("/var/log/iof-nightly-run.log")
NIGHTLY_LOG = Path("/var/log/iof-nightly.log")
# Вывод iof update, запущенного из панели: панель перезапускается раньше, чем покажет его целиком
UPDATE_LOG = Path("/var/log/iof-update.log")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'",
}


# Состояние узлов

def to_int(v, default=0):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return default


def to_float(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def percent(a, b):
    # Так же, как percent() в iof: округление до целого
    return int(a * 100 / b + 0.5) if b > 0 else 0


def parse_status(text):
    """Блоки "== имя" + key=value из `iof api status` в список словарей."""
    raw, cur = [], None
    for line in text.splitlines():
        if line.startswith("== "):
            cur = {"name": line[3:].strip()}
            raw.append(cur)
        elif cur is not None and "=" in line:
            k, v = line.split("=", 1)
            cur[k.strip()] = v.strip()
    return [shape_node(r) for r in raw]


def shape_node(r):
    issues = [s.strip() for s in r.get("issues", "").split(";") if s.strip()]
    node = {
        "name": r["name"],
        "addr": r.get("addr", ""),
        "title": r.get("title") or r["name"],
        "reachable": r.get("reachable") == "yes",
        "issues": issues,
        "ok": not issues,
    }
    if not node["reachable"]:
        return node

    cpus = max(to_int(r.get("cpus"), 1), 1)
    load1 = to_float(r.get("load1"))
    mem_used, mem_total = to_int(r.get("mem_used_mb")), to_int(r.get("mem_total_mb"))
    disk_used, disk_total = to_int(r.get("disk_used_kb")), to_int(r.get("disk_total_kb"))
    node.update({
        "ms": to_int(r.get("ms")),
        "uptime_s": to_int(r.get("uptime_s")),
        "nightly_active": {"yes": True, "no": False}.get(r.get("nightly_active")),
        "hy2": {
            "installed": r.get("hy2_installed") == "yes",
            "state": r.get("hy2_state", ""),
            "udp": r.get("hy2_udp") == "yes",
            "port": r.get("hy2_port", ""),
            "range": r.get("hy2_range", ""),
            "auth": r.get("hy2_auth", ""),
            "users": to_int(r.get("hy2_users")),
            "version": r.get("hy2_ver", ""),
        },
        "awg": {
            "state": r.get("awg_state", "none"),
            "port": r.get("awg_port", ""),
            "peers": to_int(r.get("awg_peers")),
            "online": to_int(r.get("awg_online")),
        },
        "cpu": {"pct": int(load1 * 100 / cpus + 0.5), "load1": load1, "cpus": cpus},
        "mem": {"pct": percent(mem_used, mem_total), "used_mb": mem_used, "total_mb": mem_total},
        "disk": {"pct": percent(disk_used, disk_total), "used_kb": disk_used, "total_kb": disk_total},
    })
    return node


class StatusCache:
    """Опрос узлов идёт по SSH и занимает секунды, поэтому результат кэшируется,
    а одновременные запросы ждут один общий опрос, а не запускают свои."""

    def __init__(self, iof, ttl, command="status"):
        self.iof = iof
        self.ttl = ttl
        self.command = command
        self.lock = threading.Lock()
        self.data = None

    def get(self, force=False):
        with self.lock:
            if self.usable(force):
                return dict(self.data, cached=True)
            self.data = self.probe()
            return dict(self.data, cached=False)

    def usable(self, force):
        age = time.time() - self.data["status_at"] if self.data else None
        # Принудительное обновление не чаще раза в 5 секунд
        return age is not None and (age < 5 or (not force and age < self.ttl))

    def fresh(self, force=False):
        """Ответит ли get(force) сразу, без опроса узлов. Не ждёт: если опрос уже идёт, ответ — нет.
        По нему бот решает, писать ли сначала «опрашиваю узлы…»."""
        if not self.lock.acquire(blocking=False):
            return False
        try:
            return self.usable(force)
        finally:
            self.lock.release()

    def invalidate(self):
        with self.lock:
            self.data = None

    def probe(self):
        t0 = time.time()
        env = dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8")
        try:
            p = subprocess.run([self.iof, "api", self.command], capture_output=True,
                               timeout=180, env=env, stdin=subprocess.DEVNULL)
        except FileNotFoundError:
            return self.failed(t0, f"не найден {self.iof}")
        except subprocess.TimeoutExpired:
            return self.failed(t0, "опрос узлов не уложился в 180 секунд")
        out = p.stdout.decode("utf-8", "replace")
        if p.returncode != 0:
            err = p.stderr.decode("utf-8", "replace").strip().splitlines()
            return self.failed(t0, err[-1] if err else f"iof завершился с кодом {p.returncode}")
        # Старый iof не знает api и печатает справку
        if out.strip() and not out.startswith("== "):
            return self.failed(t0, f"iof не поддерживает «iof api {self.command}», обнови скрипт на сервере")
        return {"status_at": time.time(), "probe_s": round(time.time() - t0, 2),
                "status_error": None, "nodes": parse_status(out)}

    @staticmethod
    def failed(t0, msg):
        return {"status_at": time.time(), "probe_s": round(time.time() - t0, 2),
                "status_error": msg, "nodes": []}


def public_ip(value):
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return None
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip if ip.is_global and not (ip.is_multicast or ip.is_reserved) else None


def resolve_node_ip(addr):
    """Клиентский адрес: публичный IPv4 первым, IPv6 для домена без публичного IPv4."""
    try:
        ipaddress.ip_address(addr)
    except ValueError:
        try:
            result = subprocess.run(["getent", "--", "ahosts", addr], capture_output=True,
                                    text=True, encoding="ascii", errors="replace", timeout=3, check=True)
        except (OSError, subprocess.SubprocessError):
            return None
        ips = (public_ip(line.partition(" ")[0]) for line in result.stdout.splitlines())
        ip = min((ip for ip in ips if ip is not None), key=lambda ip: ip.version, default=None)
    else:
        ip = public_ip(addr)
    return str(ip) if ip is not None else None


def lookup_countries(ips):
    """Запрос к базе геолокации: передаём только публичные IP, без имён и SSH-адресов."""
    request = Request("https://api.country.is/", data=json.dumps(ips).encode("ascii"),
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=4) as response:
            rows = json.loads(response.read(16384))
    except (OSError, ValueError, HTTPException):
        return {}
    if not isinstance(rows, list):
        return {}
    return {row["ip"]: row["country"] for row in rows
            if isinstance(row, dict) and row.get("ip") in ips
            and isinstance(row.get("country"), str) and re.fullmatch(r"[A-Z]{2}", row["country"])}


class CountryCache:
    """Один фоновый поток на панель. HTTP-обработчик читает кэш, пока DNS и геосервис отвечают."""

    def __init__(self):
        self.lock = threading.Lock()
        self.addresses = {}
        self.countries = {}
        self.worker = None

    def get(self, addresses):
        now = time.monotonic()
        countries, pending = {}, []
        with self.lock:
            for addr in dict.fromkeys(addresses):
                resolve_at, ip = self.addresses.get(addr, (0, None))
                lookup_at, country = self.countries.get(ip, (0, None))
                if country:
                    countries[addr] = country
                if now >= resolve_at or (ip and now >= lookup_at):
                    pending.append(addr)
            if pending and (self.worker is None or not self.worker.is_alive()):
                self.worker = threading.Thread(target=self.refresh, args=(pending,), daemon=True, name="iof-country")
                self.worker.start()
        return {"countries": countries, "pending": bool(pending)}

    def refresh(self, addresses):
        missing = set()
        for addr in addresses:
            with self.lock:
                resolve_at, ip = self.addresses.get(addr, (0, None))
            if time.monotonic() >= resolve_at:
                ip = resolve_node_ip(addr)
                with self.lock:
                    self.addresses[addr] = (time.monotonic() + 60, ip)
            with self.lock:
                lookup_at, _ = self.countries.get(ip, (0, None))
            if ip and time.monotonic() >= lookup_at:
                missing.add(ip)
        ips = sorted(missing)
        # Геосервис принимает до 100 адресов в запросе.
        for start in range(0, len(ips), 100):
            batch = ips[start:start + 100]
            result = lookup_countries(batch)
            now = time.monotonic()
            with self.lock:
                for ip in batch:
                    country = result.get(ip)
                    self.countries[ip] = (now + (86400 if country else 300), country)


# Файлы iof

def read_conf(path, fields):
    """Строки "a | b | c" без комментариев, как read_nodes / read_relays в iof."""
    rows = []
    try:
        lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return rows
    for line in lines:
        parts = [p.strip() for p in line.split("|")]
        if not parts[0] or parts[0].startswith("#"):
            continue
        parts += [""] * (fields - len(parts))
        rows.append(parts[:fields])
    return rows


def read_index(path):
    """index.tsv: логин<TAB>подпись<TAB>создан. Пароли и ключи лежат в других файлах."""
    out = []
    try:
        lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return out
    for line in lines:
        parts = line.split("\t")
        if len(parts) >= 2 and parts[0]:
            out.append({"name": parts[0], "label": parts[1], "created": parts[2] if len(parts) > 2 else ""})
    return out


def read_relays(base):
    addr = {name: a for name, a, _, _ in read_conf(base / "nodes.conf", 4)}
    titles = {name: t or name for name, _, _, t in read_conf(base / "nodes.conf", 4)}
    relays = []
    for node, via, hyl, hyd, awl, awd in read_conf(base / "relays.conf", 6):
        via_addr = addr.get(via, "")

        def endpoint(port):
            return f"{via_addr}:{port}" if port and port != "-" else None

        relays.append({
            "node": node, "via": via,
            "label": f"{titles.get(node, node)} via {titles.get(via, via)}",
            "hy2": endpoint(hyl), "hy2_target": f"{addr.get(node, '')}:{hyd}" if hyd not in ("", "-") else None,
            "awg": endpoint(awl), "awg_target": f"{addr.get(node, '')}:{awd}" if awd not in ("", "-") else None,
        })
    return relays


# Логины групп Hysteria2 iof делает из латиницы, цифр и "_" (slugify), путь собирается только из таких
SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")


HY2_PORTS = re.compile(r"^[0-9]+([,-][0-9]+)*$")


def parse_hy2_link(url):
    """hy2://пароль@хост:порт/?...#Подпись%20%7C%20Узел -> поля для страницы без пароля. У группы
    со сменой портов порт — список «443,10000-19999»: urlsplit его не разбирает, он берётся строкой."""
    u = urlsplit(url)
    title = unquote(u.fragment)
    node = title.split(" | ", 1)[1] if " | " in title else title
    hostport = u.netloc.rsplit("@", 1)[-1]
    host, _, ports = hostport.rpartition(":")
    if not host or not HY2_PORTS.match(ports):
        host, ports = hostport, ""
    return {"url": url, "title": title, "node": node, "host": host.strip("[]"),
            "port": ports or None, "hop": "," in ports or "-" in ports, "relay": " via " in node}


def hy2_group_file(base, name):
    return base / "hy2" / f"{name}.txt" if SAFE_NAME.match(name) else None


def read_hy2_links(path):
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    return [line.strip() for line in lines if line.strip().startswith("hy2://")]


def read_hy2_groups(base):
    groups = []
    for g in read_index(base / "hy2" / "index.tsv"):
        path = hy2_group_file(base, g["name"])
        if path is None:
            continue
        g["file"] = str(path)
        g["links"] = [parse_hy2_link(url) for url in read_hy2_links(path)]
        # Метка iof hy2 add --hop: в ссылках группы список портов
        g["hop"] = (base / "hy2" / f"{g['name']}.hop").exists()
        groups.append(g)
    return groups


def qr_svg(text, level):
    """SVG с QR-кодом через qrencode. None, если qrencode нет или текст не помещается."""
    exe = shutil.which("qrencode")
    if not exe:
        return None
    # --svg-path рисует код одним контуром, файл в разы меньше. Старые qrencode его не знают
    for extra in (["--svg-path"], []):
        try:
            p = subprocess.run([exe, "-t", "SVG", *extra, "-l", level, "-m", "2", "-s", "6", "-o", "-"],
                               input=text.encode("utf-8"), capture_output=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            return None
        if p.returncode == 0 and p.stdout:
            return p.stdout
    return None


def qr_png(text, level="M"):
    """PNG с QR-кодом через qrencode, для Telegram-бота: SVG он в фото не принимает. None, если
    qrencode нет или текст не помещается. Текст (ссылка с паролем) идёт через stdin."""
    exe = shutil.which("qrencode")
    if not exe:
        return None
    try:
        p = subprocess.run([exe, "-t", "PNG", "-l", level, "-m", "2", "-s", "8", "-o", "-"],
                           input=text.encode("utf-8"), capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return p.stdout if p.returncode == 0 and p.stdout.startswith(b"\x89PNG") else None


def read_awg_clients(base):
    clients = [c for c in read_index(base / "awg" / "index.tsv")
               if SAFE_NAME.fullmatch(c["name"]) and c["name"] not in (".", "..")]
    for c in clients:
        d = base / "awg" / c["name"]
        try:
            c["configs"] = sorted(p.stem for p in d.glob("*.conf"))
        except OSError:
            c["configs"] = []
    return clients


AWG_KEY = re.compile(r"vpn://[A-Za-z0-9_-]+={0,2}")


def read_awg_keys(base, name):
    if not any(c["name"] == name for c in read_awg_clients(base)):
        raise ValueError("нет такого клиента AmneziaWG")
    try:
        lines = (base / "awg" / name / "keys.txt").read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return []
    links, title = [], ""
    for line in lines:
        if line.startswith("== "):
            title = line[3:]
        elif AWG_KEY.fullmatch(line):
            links.append({"title": title, "url": line})
            title = ""
    return links


def read_migrate(base):
    """migrate.conf (key=value, ведёт iof migrate) -> {role, peer, self, started} или None, если
    переноса нет. role: source на старом управляющем сервере, target на новом; self (только на старом):
    как новый сервер заходит на старый. Номер переноса не отдаётся."""
    try:
        lines = (base / "migrate.conf").read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    kv = dict(line.split("=", 1) for line in lines if "=" in line)
    if kv.get("role") not in ("source", "target"):
        return None
    return {"role": kv["role"], "peer": kv.get("peer", ""), "self": kv.get("self", ""),
            "started": kv.get("started", "")}


CONTROLLER_NAME = "@controller"  # Служебное имя панели, недопустимое для VPN-узла.
NODE_NOTE_LIMIT = 4000


def node_note_path(base, name):
    if not isinstance(name, str) or not (name == CONTROLLER_NAME or NODE_NAME.fullmatch(name)):
        raise ValueError("недопустимое имя узла")
    return base / "node-notes" / (name + ".txt")


def read_node_note(base, name):
    try:
        return node_note_path(base, name).read_text(encoding="utf-8")
    except FileNotFoundError:
        return ""
    except (OSError, ValueError):
        return None


def write_node_note(base, name, note):
    path = node_note_path(base, name)
    if not isinstance(note, str) or len(note) > NODE_NOTE_LIMIT or "\0" in note:
        raise ValueError(f"заметка должна быть текстом до {NODE_NOTE_LIMIT} знаков")
    note = note.replace("\r\n", "\n").replace("\r", "\n")
    note.encode("utf-8")  # Проверка до записи, в том числе для непарных суррогатов в JSON.
    with (base / "setup.lock").open("a") as setup_lock:
        fcntl.flock(setup_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if read_migrate(base):
            raise BlockingIOError("идёт перенос управления")
        with (base / "node-notes.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            rows = read_conf(base / "nodes.conf", 4)
            if name not in {row[0] for row in rows} and name != controller_name(rows, None):
                raise LookupError("узел не найден")
            if note.strip():
                path.parent.mkdir(mode=0o700, exist_ok=True)
                atomic_write(path, note)
            else:
                path.unlink(missing_ok=True)
                note = ""
    return note


def controller_name(rows, migrate):
    if migrate and migrate["role"] == "target":
        # В копии nodes.conf запись local уже новая, но до finish управляет ещё старый сервер.
        peer = migrate["peer"].removesuffix(":22")
        return next((n for n, _, ssh, _ in rows if peer and ssh.removesuffix(":22") == peer), None)
    return next((n for n, _, ssh, _ in rows if ssh in ("", "local")), CONTROLLER_NAME)


def dedicated_controller(srv, force):
    data = srv.controller_cache.get(force)
    nodes = data.pop("nodes")
    if nodes:
        node = dict(nodes[0], name=CONTROLLER_NAME)
    else:
        issue = data["status_error"] or "не удалось собрать данные управляющего сервера"
        node = shape_node({"name": CONTROLLER_NAME, "title": socket.gethostname(), "issues": issue})
    return data, dict(node, controller=True, dedicated=True, local=True)


def dashboard_nodes(srv, nodes, migrate, force):
    """Строка управляющего сервера и порядок нужны только Обзору."""
    rows = read_conf(srv.base / "nodes.conf", 4)
    name = controller_name(rows, migrate)
    targets = {n: ssh for n, _, ssh, _ in rows}
    result = [dict(n, controller=n["name"] == name, local=targets[n["name"]] in ("", "local"))
              for n in nodes if n["name"] in targets]
    if name == CONTROLLER_NAME:
        _, node = dedicated_controller(srv, force)
        result.insert(0, node)
    elif name is not None and not any(n["controller"] for n in result):
        _, addr, ssh, title = next(row for row in rows if row[0] == name)
        node = shape_node({"name": name, "addr": addr, "title": title, "issues": "нет данных опроса"})
        result.insert(0, dict(node, controller=True, local=ssh in ("", "local")))
    return sorted(result, key=lambda node: not node["controller"])


def read_check(base):
    """check.last (итог последнего iof check, key=value) -> {at, total, bad, problems, changes} или None.
    at — время проверки (unix), по времени изменения файла: так браузеру не важен часовой пояс сервера."""
    path = base / "check.last"
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        at = path.stat().st_mtime
    except OSError:
        return None
    kv = dict(line.split("=", 1) for line in lines if "=" in line)
    return {"at": at, "total": to_int(kv.get("total")), "bad": to_int(kv.get("bad")),
            "problems": kv.get("problems", "").split(), "changes": to_int(kv.get("changes"))}


def tail_lines(path, limit=65536):
    """Последние строки файла (не больше limit байт), None, если файла нет."""
    try:
        with open(path, "rb") as f:
            size = f.seek(0, os.SEEK_END)
            f.seek(max(0, size - limit))
            data = f.read()
    except OSError:
        return None
    lines = data.decode("utf-8", "replace").splitlines()
    # Первая строка могла попасть не целиком
    return lines[1:] if size > limit else lines


RUN_HEAD = re.compile(r"^== (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)$")


def read_service_run(path, summary_prefix="Выполнено на "):
    """Последний запуск cron-задачи: блок от строки «== дата» до конца."""
    lines = tail_lines(path)
    starts = [i for i, line in enumerate(lines or []) if RUN_HEAD.match(line)]
    if not starts:
        return None
    block = lines[starts[-1]:]
    summary = next((line for line in reversed(block) if line.startswith(summary_prefix)), "")
    return {"started": RUN_HEAD.match(block[0]).group(1), "summary": summary, "log": block[1:][-80:]}


def read_nightly_local(path):
    """Последнее обслуживание этого сервера как узла: строки "== дата шаг" и ошибки apt (E:)."""
    lines = tail_lines(path) or []
    heads = [i for i, line in enumerate(lines) if line.startswith("== ")]
    updates = [k for k, i in enumerate(heads) if "обновление" in lines[i]]
    if not updates:
        return None
    k = updates[-1]
    # У управляющего сервера перед обновлением ещё строка «жду 5 минут»
    if k > 0 and "жду" in lines[heads[k - 1]]:
        k -= 1
    block = lines[heads[k]:]
    return {"steps": [line[3:] for line in block if line.startswith("== ")],
            "errors": [line for line in block if line.startswith("E: ")][-5:]}


def read_update_log(path):
    """Последний iof update из панели: {at (unix), lines} или None."""
    lines = tail_lines(path, 32768)
    if lines is None:
        return None
    try:
        at = path.stat().st_mtime
    except OSError:
        return None
    return {"at": at, "lines": [ANSI.sub("", line) for line in lines][-120:]}


def iof_api(iof, args, timeout):
    """Вывод iof api ... (key=value по строке) -> (словарь, ошибка или None). Повторяющиеся ключи
    cron и commit собираются в списки."""
    env = dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8", GIT_TERMINAL_PROMPT="0")
    try:
        p = subprocess.run([iof, *args], capture_output=True, timeout=timeout, env=env, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        return {}, f"не найден {iof}"
    except subprocess.TimeoutExpired:
        return {}, f"iof {' '.join(args)} не уложился в {timeout} секунд"
    if p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace").strip().splitlines()
        return {}, (err[-1] if err else f"iof завершился с кодом {p.returncode}").removeprefix("Ошибка: ")
    out = {key: [] for key in ("cron", "commit", "stable_commit_log", "test_commit_log")}
    for line in p.stdout.decode("utf-8", "replace").splitlines():
        k, sep, v = line.partition("=")
        if not sep:
            continue
        if k in ("cron", "commit", "stable_commit_log", "test_commit_log"):
            out[k].append(v)
        else:
            out[k] = v
    return out, None


def iof_json(iof, args, timeout):
    """Вывод iof api ... в виде JSON (iof api audit) -> (объект, ошибка или None)."""
    env = dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8")
    try:
        p = subprocess.run([iof, *args], capture_output=True, timeout=timeout, env=env, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        return {}, f"не найден {iof}"
    except subprocess.TimeoutExpired:
        return {}, f"iof {' '.join(args)} не уложился в {timeout} секунд"
    if p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace").strip().splitlines()
        return {}, (err[-1] if err else f"iof завершился с кодом {p.returncode}").removeprefix("Ошибка: ")
    try:
        data = json.loads(p.stdout.decode("utf-8", "replace"))
    except ValueError:
        data = None
    if not isinstance(data, dict):
        return {}, f"iof {' '.join(args)} вернул не JSON"
    return data, None


# Задачи: команды iof, которые что-то меняют. Одна за раз, лог хранится в памяти

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
# iof печатает ссылки, а лог задачи доступен на всех страницах панели
HY2_SECRET = re.compile(r"(hy2://)[^@\s]+@")
# Строки, после которых задача считается выполненной с ошибками, хотя код 0: hy2 install и hy2 del,
# если на части узлов не получилось, migrate start, если новый сервер видит не все узлы,
# hy2 add и hy2 refresh, если ссылку выдали не все узлы
WARN_LINES = ("Ошибки (", "Не выдали ссылку (", "Не удалось обновить: ", "Внимание: на ")


class Jobs:
    KEEP = 10      # сколько последних задач помнить
    MAX_LOG = 600  # строк лога на задачу
    TIMEOUT = 900  # секунд на один шаг

    def __init__(self, on_done):
        self.on_done = on_done
        self.lock = threading.Lock()
        self.items = []
        self.running = False

    def busy(self):
        with self.lock:
            return self.running

    def list(self):
        with self.lock:
            return [dict(j, log=list(j["log"])) for j in reversed(self.items)]

    def start(self, title, steps, kind):
        """steps: [(подпись для лога, argv, stdin bytes или None[, коды выхода «выполнено с проблемами»])],
        kind: по нему страница находит свои задачи (node, migrate, hy2, service, audit, node:<имя>,
        bot — задачи Telegram-бота). None, если занято."""
        with self.lock:
            if self.running:
                return None
            self.running = True
            job = {"id": secrets.token_hex(6), "kind": kind, "title": title, "state": "running",
                   "started": time.time(), "finished": None, "log": []}
            self.items = (self.items + [job])[-self.KEEP:]
        threading.Thread(target=self.run, args=(job, steps), daemon=True).start()
        return job

    def say(self, job, line):
        with self.lock:
            job["log"].append(line)
            del job["log"][:-self.MAX_LOG]

    def run(self, job, steps):
        env = dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8")
        state = "ok"
        try:
            for label, argv, stdin, *extra in steps:
                # iof check выходит с кодом 1, если на узлах проблемы: это итог проверки, а не ошибка.
                # Но с «Ошибка: …» в выводе (die, n_err) тот же код — настоящая ошибка
                warn_rc, failed = (extra[0] if extra else ()), False
                self.say(job, f"$ {label}")
                p = subprocess.Popen(argv, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL)
                timer = threading.Timer(self.TIMEOUT, p.kill)
                timer.start()
                try:
                    if stdin is not None:
                        try:
                            p.stdin.write(stdin)
                            p.stdin.close()
                        except BrokenPipeError:
                            pass
                    for raw in p.stdout:
                        line = ANSI.sub("", raw.decode("utf-8", "replace")).rstrip("\n").split("\r")[-1]
                        line = HY2_SECRET.sub(r"\1********@", line)
                        line = AWG_KEY.sub("vpn://********", line)
                        if line.strip():
                            self.say(job, line)
                        if line.startswith(WARN_LINES):
                            state = "warn"
                        failed = failed or line.startswith("Ошибка")
                    rc = p.wait()
                finally:
                    timer.cancel()
                    p.stdout.close()
                if rc != 0 and rc in warn_rc and not failed:
                    state = "warn"
                elif rc != 0:
                    self.say(job, f"Команда завершилась с кодом {rc}")
                    state = "error"
                    break
        except OSError as e:
            self.say(job, f"Не удалось запустить: {e}")
            state = "error"
        finally:
            with self.lock:
                job["state"] = state
                job["finished"] = time.time()
                self.running = False
            self.on_done()


# Проверки полей формы, те же, что делает iof (node add, migrate start), чтобы ошибки было видно
# сразу в форме. iof всё равно проверяет их ещё раз сам
NODE_NAME = re.compile(r"^[A-Za-z0-9._-]{1,40}$")
NODE_HOST = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$")
NODE_USER = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
SSH_TARGET = re.compile(r"^[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:[0-9]{1,5})?$")


def text_field(body, key, limit):
    v = body.get(key, "")
    if not isinstance(v, str):
        raise ValueError(f"поле {key}: нужна строка")
    v = v.strip()
    if len(v) > limit:
        raise ValueError(f"поле {key}: слишком длинное")
    return v


def login_fields(body):
    """Хост, SSH-порт, пользователь и способ входа из формы -> (host, port, user, аргументы iof
    для способа входа, stdin). Пароль и ключ уходят в iof через stdin, в аргументах их нет."""
    host, user, auth = text_field(body, "host", 253), text_field(body, "user", 32) or "root", text_field(body, "auth", 16)
    if not NODE_HOST.match(host):
        raise ValueError("хост: IPv4 или имя хоста (латиница, цифры, точка, дефис)")
    if not NODE_USER.match(user):
        raise ValueError("пользователь: строчная латиница, цифры, _ и -")
    try:
        port = int(body.get("port") or 22)
    except (TypeError, ValueError):
        port = 0
    if not 1 <= port <= 65535:
        raise ValueError("SSH-порт: число от 1 до 65535")

    if auth == "password":
        password = body.get("password", "")
        if not isinstance(password, str) or not password or len(password) > 1024 or "\n" in password:
            raise ValueError("пароль: обязателен, одной строкой")
        return host, port, user, ["--password-stdin"], (password + "\n").encode("utf-8")
    if auth == "key":
        key = body.get("key", "")
        if (not isinstance(key, str) or len(key) > 16384
                or ("PRIVATE KEY" not in key and "PuTTY" not in key)):
            raise ValueError("ключ: вставь приватный ключ OpenSSH целиком (-----BEGIN ... PRIVATE KEY-----)")
        return host, port, user, ["--key-stdin"], key.encode("utf-8")
    if auth == "installed":
        return host, port, user, ["--key-installed"], None
    raise ValueError("способ входа: пароль, ключ или ключ iof уже добавлен")


def template_path(srv):
    """Путь проверяется при каждом запросе: setup не требует перезапуска панели."""
    explicit = getattr(srv, "hy2_template", None)
    if explicit:
        return Path(explicit)
    system = Path("/etc/hysteria/config.yaml")
    return system if system.is_file() else srv.base / "hy2-template.yaml"


def setup_view(srv):
    """Только локальные файлы и несекретные поля, без опроса StatusCache и SSH."""
    nodes = read_conf(srv.base / "nodes.conf", 4)
    state = {}
    try:
        for line in (srv.base / "setup.state").read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition("=")
            if key in ("mode", "phase", "name", "addr"):
                state[key] = value
    except OSError:
        pass
    local = next((r for r in nodes if (r[2] or "local") == "local"), None)
    return {"template": template_path(srv).is_file(), "nodes": len(nodes),
            "local": {"name": local[0], "addr": local[1]} if local else None,
            "state": state, "busy": srv.jobs.busy(), "migrate": read_migrate(srv.base)}


def setup_steps(iof, body):
    """Мастер передаёт только публичные параметры; пароли создаёт сама команда."""
    mode = body.get("mode")
    if mode not in ("local", "template-only"):
        raise ValueError("выбери роль управляющего сервера")
    argv = [iof, "setup"]
    if mode == "template-only":
        argv += ["--template-only"]
    else:
        name = text_field(body, "name", 40)
        addr = text_field(body, "addr", 253)
        title = text_field(body, "title", 64)
        if not NODE_NAME.fullmatch(name) or name in (".", "..", "all"):
            raise ValueError("неверное имя узла")
        if (not NODE_HOST.fullmatch(addr) or addr.lower() == "localhost"
                or addr.startswith("127.") or addr == "0.0.0.0"):
            raise ValueError("укажи адрес для VPN-клиентов, не localhost SSH-туннеля")
        if "|" in title or "\t" in title:
            raise ValueError("неверная подпись узла")
        argv += ["--name", name, "--addr", addr, "--title", title or name]
    if "port" in body:
        port = body["port"]
        if isinstance(port, bool) or not re.fullmatch(r"[0-9]{1,5}", str(port)) or not 1 <= int(port) <= 65535:
            raise ValueError("UDP-порт: число от 1 до 65535")
        argv += ["--port", str(port)]
    if "obfs" in body:
        if body["obfs"] not in ("none", "salamander"):
            raise ValueError("обфускация: none или salamander")
        argv += ["--obfs", body["obfs"]]
    return "Первоначальная настройка", [(shlex.join(["iof", *argv[1:]]), argv, None)]


def node_add_steps(iof, body, existing):
    """Поля формы -> (заголовок задачи, шаги для Jobs). ValueError с текстом для формы."""
    name, addr, title = text_field(body, "name", 40), text_field(body, "addr", 253), text_field(body, "title", 64)
    if not NODE_NAME.match(name):
        raise ValueError("имя узла: латиница, цифры, точка, дефис, подчёркивание")
    if name in existing:
        raise ValueError(f"узел {name} уже есть в nodes.conf")
    if name == "all" and (body.get("install_hy2") or body.get("install_awg")):
        raise ValueError("имя all зарезервировано при установке VPN")
    host, port, user, auth_args, stdin = login_fields(body)
    if addr and not NODE_HOST.match(addr):
        raise ValueError("адрес для клиентов: IPv4 или имя хоста")
    if "|" in title:
        raise ValueError("подпись не может содержать |")

    argv = [iof, "node", "add", name, host, title, str(port), "--user", user, "--addr", addr or host, *auth_args]
    # В лог идёт команда без пароля и ключа: они уходят в iof через stdin
    steps = [(shlex.join(["iof", *argv[1:]]), argv, stdin)]
    if body.get("install_hy2"):
        steps.append((f"iof hy2 install {name}", [iof, "hy2", "install", name], None))
    if body.get("install_awg"):
        steps.append(step(iof, "awg", "install", "--", name))
    return f"Добавление сервера {name} ({host})", steps


def migrate_steps(iof, body, migrate):
    """Кнопка на странице «Перенос» -> (заголовок задачи, шаги для Jobs). migrate — состояние
    из read_migrate. ValueError с текстом для формы."""
    action = body.get("action")
    role = migrate["role"] if migrate else ""
    if action == "start":
        if role == "target":
            raise ValueError("этот сервер сам принимает управление, сначала заверши тот перенос")
        host, port, user, auth_args, stdin = login_fields(body)
        self_target = text_field(body, "self", 300)
        if self_target and not SSH_TARGET.match(self_target):
            raise ValueError("адрес этого сервера: вид root@адрес или root@адрес:порт")
        argv = [iof, "migrate", "start", host, str(port), "--user", user, *auth_args]
        if self_target:
            argv += ["--self", self_target]
        return f"Перенос управления на {host}", [(shlex.join(["iof", *argv[1:]]), argv, stdin)]
    if action == "finish":
        if role != "target":
            raise ValueError("этот сервер не принимает управление")
        argv = [iof, "migrate", "finish", *(["--skip-old"] if body.get("skip_old") else [])]
        return "Завершение переноса", [(shlex.join(["iof", *argv[1:]]), argv, None)]
    if action == "cancel":
        if role != "source":
            raise ValueError("отсюда перенос не начат")
        argv = [iof, "migrate", "cancel"]
        return "Отмена переноса", [(shlex.join(["iof", *argv[1:]]), argv, None)]
    raise ValueError("неизвестное действие")


def step(iof, *args):
    """Шаг задачи без stdin: команда iof с аргументами и она же для лога."""
    return shlex.join(["iof", *args]), [iof, *args], None


# iof и так откажет, пока отсюда идёт перенос, но так ошибка видна сразу
def not_migrating(migrate):
    if migrate and migrate["role"] == "source":
        raise ValueError("идёт перенос управления на другой сервер, изменения здесь заблокированы")


def hy2_steps(iof, body, groups, migrate):
    """Кнопки групп на странице «Hysteria2» -> (заголовок задачи, шаги). groups — из read_index."""
    not_migrating(migrate)
    action = body.get("action")
    if action == "add":
        label = text_field(body, "label", 64)
        if not label:
            raise ValueError("подпись: обязательна")
        if any(c in label for c in "|\t\r\n"):
            raise ValueError("подпись не может содержать |")
        # Повтор с той же подписью пересобирает группу, как и в терминале. hop: true или false
        # включает или выключает список портов в ссылках группы, без него остаётся как было
        hop = body.get("hop")
        if hop is not None and not isinstance(hop, bool):
            raise ValueError("hop: true или false")
        extra = [] if hop is None else ["--hop" if hop else "--no-hop"]
        if hop is not None:
            verb = "Список портов в ссылках: " + ("включение" if hop else "выключение") + ", группа"
        else:
            verb = "Пересборка группы" if any(g["label"] == label for g in groups) else "Создание группы"
        return f"{verb} «{label}»", [step(iof, "hy2", "add", label, *extra)]
    if action == "del":
        name = text_field(body, "name", 100)
        group = next((g for g in groups if g["name"] == name), None)
        if not group or not SAFE_NAME.match(name):
            raise ValueError("нет такой группы")
        return f"Удаление группы «{group['label']}»", [step(iof, "hy2", "del", name)]
    if action == "refresh":
        return "Пересборка всех групп Hysteria2", [step(iof, "hy2", "refresh")]
    raise ValueError("неизвестное действие")


def awg_steps(iof, body, clients, migrate):
    not_migrating(migrate)
    action = body.get("action")
    if action == "add":
        label = text_field(body, "label", 64)
        if not label or any(c == "|" or ord(c) < 32 or ord(c) == 127 for c in label):
            raise ValueError("введи имя клиента без | и управляющих символов")
        title = "Дополнение профилей клиента" if any(c["label"] == label for c in clients) else "Создание клиента"
        return f"{title} «{label}»", [step(iof, "awg", "add", label)]
    if action == "del":
        name = text_field(body, "name", 100)
        client = next((c for c in clients if c["name"] == name), None)
        if client is None:
            raise ValueError("нет такого клиента AmneziaWG")
        return f"Удаление клиента «{client['label']}»", [step(iof, "awg", "del", name)]
    if action == "refresh":
        return "Пересборка ссылок AmneziaWG", [step(iof, "awg", "refresh")]
    raise ValueError("неизвестное действие")


def node_steps(iof, body, conf, relays, hy2_template, migrate):
    """Кнопки на странице узла -> (имя узла, заголовок задачи, шаги). conf — строки nodes.conf."""
    name = text_field(body, "name", 40)
    if name not in {row[0] for row in conf}:
        raise ValueError(f"узла {name} нет в nodes.conf")
    action = body.get("action")
    # iof hy2 install и restart принимают шаблоны узлов, а all значит «все»
    if name == "all" and action not in ("delete", "rename"):
        raise ValueError("узел с именем all так не выбрать, используй терминал")
    if action == "restart_hy2":
        return name, f"Перезапуск Hysteria2 на {name}", [step(iof, "hy2", "restart", name)]
    not_migrating(migrate)
    if action == "rename":
        new_name = text_field(body, "new_name", 40)
        if not SAFE_NAME.fullmatch(new_name) or new_name in (".", "..", "all"):
            raise ValueError("имя: латиница, цифры, точка, дефис, подчёркивание; ., .. и all запрещены")
        if new_name != name and new_name in {row[0] for row in conf}:
            raise ValueError(f"узел {new_name} уже есть")
        return name, f"Переименование узла {name} в {new_name}", [step(iof, "node", "rename", name, new_name)]
    if action == "install_hy2":
        if not hy2_template.is_file():
            raise ValueError(f"нет шаблона {hy2_template} для установки Hysteria2")
        force = bool(body.get("force"))
        verb = "Переустановка" if force else "Установка"
        return name, f"{verb} Hysteria2 на {name}", [step(iof, "hy2", "install", name, *(["--force"] if force else []))]
    if action == "install_awg":
        port = body.get("port")
        if port is not None and (type(port) is not int or not 1 <= port <= 65535):
            raise ValueError("порт UDP должен быть числом от 1 до 65535")
        extra = ["--port", str(port)] if port is not None else []
        return name, f"Установка AmneziaWG 2.0 на {name}", [step(iof, "awg", "install", *extra, "--", name)]
    if action == "delete":
        used = next((r for r in relays if name in (r["node"], r["via"])), None)
        if used:
            raise ValueError(f"узел участвует в ретрансляторе {used['node']} через {used['via']}, "
                             f"сначала убери его: sudo iof relay del {used['node']} {used['via']}")
        # После удаления из nodes.conf ссылки и ключи AWG пересобираются уже без узла
        return name, f"Удаление узла {name}", [step(iof, "node", "del", name), step(iof, "refresh")]
    raise ValueError("неизвестное действие")


def service_steps(iof, body):
    """Кнопка «Обновить» на странице «Сервис». install.sh в конце перезапускает панель, а с ней
    и всё, что она запустила, поэтому iof update идёт отдельным юнитом systemd: он доработает,
    даже когда панель перезапустится. Лог идёт в задачу, пока панель жива, и в UPDATE_LOG целиком:
    tee -p продолжает писать в файл, когда читать из трубы уже некому."""
    action = body.get("action")
    if action not in ("update", "rollback"):
        raise ValueError("неизвестное действие")
    channel = body.get("channel", "stable")
    tag = body.get("tag", "")
    revision = body.get("revision", "")
    if channel not in ("stable", "test"):
        raise ValueError("неизвестный канал обновления")
    if not isinstance(tag, str) or not re.fullmatch(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", tag):
        raise ValueError("сначала выбери опубликованный тег релиза")
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("нужен проверенный SHA выбранного релиза")
    if action == "rollback" and (channel != "stable" or body.get("confirm_rollback") is not True):
        raise ValueError("возврат на стабильную версию требует явного подтверждения")
    if action == "update" and body.get("confirm_rollback"):
        raise ValueError("возврат — отдельное действие")
    command = [iof, "update", "--release", "--channel", channel, "--tag", tag, "--revision", revision]
    if action == "rollback":
        command.append("--allow-downgrade")
    shown = shlex.join(command)
    script = f"set -o pipefail; {shown} 2>&1 | tee -p {shlex.quote(str(UPDATE_LOG))}"
    argv = ["systemd-run", f"--unit=iof-update-{secrets.token_hex(6)}", "--collect", "--quiet", "--wait", "--pipe", "--setenv=LC_ALL=C.UTF-8"]
    if release_api := os.environ.get("IOF_RELEASE_API"):
        argv.append(f"--setenv=IOF_RELEASE_API={release_api}")
    argv += ["/bin/bash", "-c", script]
    title = "Возврат на стабильную версию" if action == "rollback" else "Обновление iof и панели"
    return f"{title}: {tag}", [(shown, argv, None)]


# Блоки страницы «Безопасность», которые умеет проверять iof audit run
AUDIT_BLOCKS = {"server": "Аудит сервера", "dpi": "Защита от РКН"}

# Действия из проверок блока «Защита от РКН»: iof сам меняет узел. Всегда на одном узле,
# после действия узел проверяется заново, чтобы проверка показала новое состояние
AUDIT_ACTIONS = {
    "hop_on": ("Смена портов Hysteria2: включение", ("hy2", "hop", "on")),
    "hop_off": ("Смена портов Hysteria2: выключение", ("hy2", "hop", "off")),
    "hy2_upgrade": ("Обновление Hysteria2", ("hy2", "upgrade")),
    "block_on": ("Блок-лист сканеров: применение", ("block", "on")),
    "block_update": ("Блок-лист сканеров: обновление", ("block", "update")),
    "block_off": ("Блок-лист сканеров: снятие", ("block", "off")),
}


def audit_steps(iof, body, nodes, migrate):
    """Кнопки «Проверить» и действия в проверках на странице «Безопасность» -> (заголовок задачи,
    шаги). nodes — имена из nodes.conf. Проверка узлы не меняет и идёт во время переноса управления,
    действия меняют, поэтому при переносе запрещены и выполняются только на одном узле."""
    action = body.get("action")
    if action is not None:
        if action not in AUDIT_ACTIONS:
            raise ValueError("неизвестное действие")
        not_migrating(migrate)
        name = text_field(body, "node", 40)
        # iof принимает шаблоны узлов, а all значит «все»: из панели — только один узел по имени
        if not name or name not in nodes or name == "all":
            raise ValueError("выбери узел из nodes.conf")
        title, args = AUDIT_ACTIONS[action]
        return f"{title}, {name}", [step(iof, *args, name), step(iof, "-n", name, "audit", "run", "dpi")]
    block, name = body.get("block"), text_field(body, "node", 40)
    if block not in AUDIT_BLOCKS:
        raise ValueError("неизвестный блок проверок")
    if not name:
        return f"{AUDIT_BLOCKS[block]}: все узлы", [step(iof, "audit", "run", block)]
    # iof -n принимает шаблоны, а all значит «все»
    if name not in nodes or name == "all":
        raise ValueError(f"узла {name} нет в nodes.conf")
    return f"{AUDIT_BLOCKS[block]}: {name}", [step(iof, "-n", name, "audit", "run", block)]


def check_steps(iof):
    """Проверка всех узлов, как по cron (команда /check бота, в панели кнопки нет): состояние в state/,
    итог в check.last, изменения в Telegram. Узлы не меняет, поэтому идёт и во время переноса.
    Код 1 — на узлах проблемы: задача тогда warn, а не error."""
    return "Проверка всех узлов (iof check)", [(*step(iof, "check"), (1,))]


def panel_check_steps(iof, body, rows):
    """Явный список имён, не шаблоны CLI; управляющая строка не выбирается массово."""
    names = body.get("nodes")
    allowed = {r[0] for r in rows if r[2] != "local"}
    if (not isinstance(names, list) or not names or len(names) > len(allowed)
            or any(not isinstance(n, str) or n not in allowed
                   or not re.fullmatch(r"[A-Za-z0-9._-]{1,40}", n)
                   or n in ("all", ".", "..") for n in names)
            or len(set(names)) != len(names)):
        raise ValueError("выбери VPN-узлы из списка, без управляющего сервера")
    return "Проверка состояния выбранных узлов", [(*step(iof, "-n", ",".join(names), "check"), (1,))]


def panel_relay_steps(iof, body, rows, relays, migrate):
    """Маршруты используют прежний CLI и Jobs; секреты и произвольные команды не принимаются."""
    not_migrating(migrate)
    names = {r[0] for r in rows if r[2] != "local"}
    node, via, action = body.get("node"), body.get("via"), body.get("action")
    if (not isinstance(node, str) or not isinstance(via, str)
            or node not in names or via not in names or node == via
            or any(not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", n) or n == "all" for n in (node, via))):
        raise ValueError("выбери два разных удалённых VPN-узла с именами из букв, цифр, дефиса и подчёркивания")
    exists = any(r["node"] == node and r["via"] == via for r in relays)
    if action == "add":
        if exists:
            raise ValueError("такой ретранслятор уже существует")
        # Ребро направлено от промежуточного узла к целевому.
        pending, visited = [node], set()
        while pending:
            current = pending.pop()
            if current == via:
                raise ValueError("маршрут создаёт цикл")
            if current not in visited:
                visited.add(current)
                pending.extend(r["node"] for r in relays if r["via"] == current)
    elif action == "del":
        if not exists:
            raise ValueError("ретранслятор уже удалён")
    else:
        raise ValueError("неизвестное действие")
    title = "Создание ретранслятора" if action == "add" else "Удаление ретранслятора"
    return f"{title}: {node} через {via}", [step(iof, "relay", action, node, via)]


def action_steps(srv, kind, body):
    """Кнопки панели и действия Telegram-бота -> (вид задачи, заголовок, шаги). kind: hy2 (группы ссылок),
    node (действия с узлом), audit (проверка и действия «Безопасности»), check. body — тело запроса
    страницы. ValueError с текстом для страницы и бота, в том числе при переносе."""
    migrate = read_migrate(srv.base)
    if kind == "hy2":
        return ("hy2", *hy2_steps(srv.iof, body, read_index(srv.base / "hy2" / "index.tsv"), migrate))
    if kind == "node":
        name, title, steps = node_steps(srv.iof, body, read_conf(srv.base / "nodes.conf", 4),
                                        read_relays(srv.base), template_path(srv), migrate)
        return f"node:{name}", title, steps
    if kind == "audit":
        names = {r[0] for r in read_conf(srv.base / "nodes.conf", 4)}
        return ("audit", *audit_steps(srv.iof, body, names, migrate))
    if kind == "check":
        return ("check", *check_steps(srv.iof))
    raise ValueError("неизвестное действие")


# Проверка доступности узлов с ПК (iof audit probe). Страница запускает мишени задачей Jobs и
# получает одноразовый билет. По билету скрипт probe.ps1 забирается один раз (в него вписываются
# мишени, их отпечатки, токен и сам билет) и один раз сдаёт сырой отчёт. Пароль панели на этих
# двух адресах не спрашивается: PowerShell его не знает, вместо него билет. Отчёт уходит в
# iof audit probe import задачей Jobs после остановки мишеней, а если Jobs занят, ждёт в памяти

PROBE_SCRIPT = Path(__file__).resolve().parent / "probe.ps1"
PROBE_PLACEHOLDER = "__IOF_PROBE_CONFIG__"


class Probes:
    MAX_REPORT = 262144  # байт в отчёте
    GRACE = 300          # секунд после конца мишеней, пока отчёт ещё принимается
    START_WAIT = 600     # секунд на запуск мишеней, пока сессии ещё нет

    def __init__(self, base):
        self.dir = base / "audit" / "probe"
        self.lock = threading.Lock()
        self.s = None  # проверка, начатая из панели: билет, адрес панели, что уже забрано

    def session(self):
        """session.json от iof audit probe start или None."""
        try:
            data = json.loads((self.dir / "session.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return data if isinstance(data, dict) and isinstance(data.get("nodes"), dict) else None

    def mine(self, s, sess):
        """Сессия iof создана этой проверкой панели, а не раньше неё или из терминала."""
        return bool(s and sess and sess.get("started", 0) >= s["created"] - 5)

    def active(self):
        sess, now = self.session(), time.time()
        with self.lock:
            s = self.s
            if not s or s["result_at"] or s["cancelled"]:
                return False
            if self.mine(s, sess):
                return not sess.get("stopped") and now < sess.get("expires", 0) + self.GRACE
            return now < s["created"] + self.START_WAIT

    def begin(self, origin, job):
        ticket = secrets.token_urlsafe(24)
        with self.lock:
            self.s = {"ticket": ticket, "origin": origin, "created": time.time(), "start_job": job,
                      "script_at": None, "result_at": None, "pending": None, "job": None, "cancelled": False}
        return ticket

    def cancel(self):
        with self.lock:
            if self.s:
                self.s["cancelled"] = True
                self.s["pending"] = None

    def check(self, ticket):
        """Билет текущей проверки -> (проверка, сессия) или текст отказа."""
        sess = self.session()
        s = self.s
        if not s or not ticket or not hmac.compare_digest(ticket.encode(), s["ticket"].encode()):
            return "билет проверки неверный или устарел"
        if s["cancelled"]:
            return "проверку остановили, начни новую на странице «Безопасность»"
        if not self.mine(s, sess):
            return None
        return s, sess

    def take_script(self, ticket):
        """Скрипт по билету один раз -> текст или (код, ошибка)."""
        try:
            template = PROBE_SCRIPT.read_text(encoding="utf-8")
            token = (self.dir / "token").read_text(encoding="utf-8").strip()
        except OSError:
            template, token = "", ""
        with self.lock:
            got = self.check(ticket)
            if isinstance(got, str):
                return HTTPStatus.FORBIDDEN, got
            if got is None:
                return HTTPStatus.CONFLICT, "мишени ещё запускаются: подожди окончания задачи и повтори"
            s, sess = got
            if s["script_at"]:
                return HTTPStatus.FORBIDDEN, "скрипт по этому билету уже выдан: начни новую проверку"
            if sess.get("stopped") or time.time() > sess.get("expires", 0):
                return HTTPStatus.FORBIDDEN, "мишени уже остановлены: начни новую проверку"
            if PROBE_PLACEHOLDER not in template or not token:
                return HTTPStatus.INTERNAL_SERVER_ERROR, f"нет {PROBE_SCRIPT} или токена мишеней, переустанови панель: sudo iof update"
            s["script_at"] = time.time()
        cfg = {
            "v": 1, "session": sess["id"], "expires": sess["expires"], "origin": s["origin"], "ticket": s["ticket"],
            "token": token, "lists": sess.get("lists", {}),
            "targets": [{"node": name, "addr": n.get("addr", ""), "ip": n.get("ip", ""), "port": n.get("port", 0),
                         "fp": n.get("fp", ""), "hy2": n.get("hy2_port") or 0}
                        for name, n in sess["nodes"].items() if n.get("state") == "started"],
        }
        # base64 из JSON только с ASCII: Windows PowerShell 5.1 читает скрипт без BOM не как UTF-8
        blob = base64.b64encode(json.dumps(cfg, ensure_ascii=True).encode("ascii")).decode("ascii")
        return template.replace(PROBE_PLACEHOLDER, blob, 1)

    def accept(self, ticket, report):
        """Отчёт по билету один раз. None или текст отказа."""
        with self.lock:
            got = self.check(ticket)
            if not isinstance(got, tuple):
                return got or "мишени ещё запускаются"
            s, sess = got
            if not s["script_at"]:
                return "по этому билету скрипт не выдавался"
            if s["result_at"]:
                return "отчёт по этому билету уже принят"
            if report.get("session") != sess.get("id"):
                return "отчёт от другой проверки"
            if time.time() > sess.get("expires", 0) + self.GRACE:
                return "проверка закончилась давно, отчёт больше не принимается: sudo iof audit probe import < файл"
            s["result_at"] = time.time()
            s["pending"] = json.dumps(report, ensure_ascii=False).encode("utf-8")
        return None

    def kick(self, jobs, iof):
        """Отчёт, ожидающий своей очереди, в задачу: остановить мишени, затем import. Так мишени
        не переживут проверку, даже если import откажет."""
        with self.lock:
            s = self.s
            if not s or not s["pending"]:
                return
            report = s["pending"]
            job = jobs.start("Проверка с ПК: результат", [step(iof, "audit", "probe", "stop"),
                             ("iof audit probe import < отчёт с ПК", [iof, "audit", "probe", "import"], report)], "probe")
            if job:
                s["pending"], s["job"] = None, job["id"]

    def state(self):
        """Состояние для страницы: сессия iof без токена и отпечатков, билет, пока скрипт не забран."""
        sess, now = self.session(), time.time()
        with self.lock:
            s = dict(self.s) if self.s else None
        mine = self.mine(s, sess)
        pub = None
        if sess:
            pub = {k: sess.get(k) for k in ("id", "started", "expires", "stopped")}
            pub["nodes"] = {name: {k: n.get(k) for k in ("addr", "state", "port", "fw", "error", "local", "check")}
                            for name, n in sess["nodes"].items()}
        out = {"session": pub, "now": now, "panel": None}
        if s and not s["cancelled"]:
            live = mine and not sess.get("stopped") and now < sess.get("expires", 0)
            out["panel"] = {
                "mine": mine, "origin": s["origin"], "start_job": s["start_job"], "job": s["job"],
                "ticket": s["ticket"] if (live or not mine) and not s["script_at"] else None,
                "script_at": s["script_at"], "result_at": s["result_at"], "pending": bool(s["pending"]),
            }
        return out


# Страница «Телеграм бот». bot.json панель читает сама, а меняет только iof bot, и не задачей Jobs:
# команды быстрые и узлы не трогают, а настройки не должны ждать, пока идёт hy2 install. Токен уходит
# в iof bot token через stdin, панель его не отдаёт и не пишет в журнал, от токена только «есть или нет».
# Код приглашения страница получает один раз, в ответе на POST; на сервере остаётся только его хэш

BOT_ROLES = ("main", "regular")
BOT_TOKEN = re.compile(r"^[0-9]{1,20}:[A-Za-z0-9_-]{20,100}$")
BOT_CLOCK = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
BOT_CODE = re.compile(r"^[0-9a-f]{64}$", re.M)
BOT_HASH = 12  # знаков хэша приглашения на странице, как в iof bot show: по ним приглашение и отзывают
# Типы уведомлений, как NOTIFY в BOT_PY iof.sh (сверяет ci/lint.sh); admins — только главным
BOT_NOTIFY = ("nodes", "audit", "nightly", "updates", "ru", "admins")
BOT_NOTIFY_MAIN = ("admins",)


def bot_kinds(role):
    return [k for k in BOT_NOTIFY if role == "main" or k not in BOT_NOTIFY_MAIN]


def bot_admin(a):
    username = a.get("username")
    role = a.get("role") if a.get("role") in BOT_ROLES else "regular"
    notify = a.get("notify")
    return {
        "id": a["id"],
        "name": a.get("name") if isinstance(a.get("name"), str) else "",
        "username": username if isinstance(username, str) and re.match(r"^[A-Za-z0-9_]{1,32}$", username) else "",
        "role": role,
        "sound": a.get("sound") is True,
        # null — по умолчанию, то есть ничего; типы, недоступные роли, не приходят и не показываются
        "notify": [k for k in bot_kinds(role) if k in notify] if isinstance(notify, list) else None,
        "added": a.get("added") if isinstance(a.get("added"), (int, float)) else None,
    }


def read_bot(base):
    """bot.json для страницы -> (настройки, ошибка или None). Поля по умолчанию как у iof bot,
    от приглашения только начало хэша, истёкшие не показываются (iof выбросит их при записи)."""
    path = base / "bot.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        data = {}
    except (OSError, ValueError) as e:
        return None, f"{path} не читается ({e}): исправь его или удали и настрой бота заново"
    if not isinstance(data, dict):
        return None, f"{path}: нужен JSON-объект, исправь его или удали"
    quiet = data.get("quiet")
    if not (isinstance(quiet, dict) and all(BOT_CLOCK.match(str(quiet.get(k, ""))) for k in ("from", "to"))):
        quiet = None
    now = time.time()
    admins = data.get("admins") if isinstance(data.get("admins"), list) else []
    invites = data.get("invites") if isinstance(data.get("invites"), list) else []
    return {
        "enabled": data.get("enabled") is True,
        "username": data.get("username") if isinstance(data.get("username"), str) else "",
        "actions": data.get("actions") is True,
        "hy2_links": data.get("hy2_links", True) is True,
        "quiet": {"from": quiet["from"], "to": quiet["to"]} if quiet else None,
        "admins": [bot_admin(a) for a in admins if isinstance(a, dict) and type(a.get("id")) is int],
        "invites": sorted(({"hash": str(i.get("hash", ""))[:BOT_HASH],
                            "role": i.get("role") if i.get("role") in BOT_ROLES else "regular",
                            "created": i.get("created"), "expires": i["expires"]}
                           for i in invites if isinstance(i, dict) and isinstance(i.get("expires"), (int, float))
                           and i["expires"] > now), key=lambda i: i["expires"]),
    }, None


def bot_flag(body, key):
    v = body.get(key)
    if not isinstance(v, bool):
        raise ValueError(f"{key}: true или false")
    return "on" if v else "off"


def bot_admin_id(body):
    uid = body.get("id")
    if type(uid) is not int or not 0 < uid < 10 ** 16:
        raise ValueError("ID админа: число")
    return str(uid)


def bot_args(body):
    """POST /api/bot -> (аргументы iof bot, stdin или None, токен для вычистки из ответа или "").
    ValueError с текстом для страницы. iof проверяет всё ещё раз сам."""
    action = body.get("action")
    if action == "token":
        if body.get("delete") is True:
            return ["token"], b"\n", ""
        token = body.get("token", "")
        if not isinstance(token, str) or len(token) > 200:
            raise ValueError("токен: строка")
        token = token.strip()
        if not BOT_TOKEN.match(token):
            raise ValueError("это не токен бота: он выглядит как 123456789:AAF... (@BotFather, /mybots, затем API Token)")
        return ["token"], (token + "\n").encode(), token
    if action == "enable":
        return [bot_flag(body, "on")], None, ""
    if action == "set":
        key = body.get("key")
        if key in ("actions", "links"):
            return ["set", key, bot_flag(body, "on")], None, ""
        if key == "quiet":
            value = body.get("value")
            if value != "off":
                parts = value.split("-") if isinstance(value, str) else []
                if len(parts) != 2 or not all(BOT_CLOCK.match(p) for p in parts):
                    raise ValueError("тихие часы: ЧЧ:ММ-ЧЧ:ММ, например 23:00-08:00, или off")
                if parts[0] == parts[1]:
                    raise ValueError("у тихих часов начало и конец совпадают")
            return ["set", "quiet", value], None, ""
        raise ValueError("неизвестная настройка")
    if action == "invite":
        role = body.get("role")
        if role not in BOT_ROLES:
            raise ValueError("роль: main или regular")
        return ["invite", role], None, ""
    if action == "invite_del":
        prefix = text_field(body, "hash", 64).lower()
        if not re.match(r"^[0-9a-f]{6,64}$", prefix):
            raise ValueError("хэш приглашения: хотя бы 6 знаков hex")
        return ["invite", "del", prefix], None, ""
    if action == "admin_set":
        uid = bot_admin_id(body)
        if "role" in body:
            if body["role"] not in BOT_ROLES:
                raise ValueError("роль: main или regular")
            return ["admin", "set", uid, "role", body["role"]], None, ""
        if "notify" in body:
            kinds = body["notify"]
            if not isinstance(kinds, list) or not all(k in BOT_NOTIFY for k in kinds):
                raise ValueError("уведомления: список типов из " + ", ".join(BOT_NOTIFY))
            return ["admin", "set", uid, "notify", ",".join(k for k in BOT_NOTIFY if k in kinds) or "off"], None, ""
        return ["admin", "set", uid, "sound", bot_flag(body, "sound")], None, ""
    if action == "admin_del":
        return ["admin", "del", bot_admin_id(body)], None, ""
    raise ValueError("неизвестное действие")


def bot_servers(base):
    servers = [{"name": "", "title": "Управляющий сервер", "route": ""}]
    if iof_bot_host:
        for name, _, ssh, title in read_conf(base / "nodes.conf", 4):
            try:
                route = iof_bot_host.route_for(ssh)
            except ValueError:
                continue
            if route and not any(s["route"] == route for s in servers):
                servers.append({"name": name, "title": title or name, "route": route})
    return servers


def bot_notify(base):
    """Куда идут уведомления iof для страниц «Сервис» и «Безопасность»: через бота (включён, есть токен,
    сервер не принимает управление при переносе) — {username, subs: {тип: сколько админов подписано}},
    иначе None, и iof шлёт узлы и аудит в TG_CHAT из iof.env, если он задан."""
    cfg, _ = read_bot(base)
    try:
        token = (base / "bot.token").stat().st_size > 0
    except OSError:
        token = False
    if not cfg or not cfg["enabled"] or not token or (read_migrate(base) or {}).get("role") == "target":
        return None
    return {"username": cfg["username"],
            "subs": {k: sum(1 for a in cfg["admins"] if k in (a["notify"] or [])) for k in BOT_NOTIFY}}


def read_daily(base):
    """Ежедневная проверка релиза и доступа к российским серверам с узлов."""
    try:
        lines = (base / "check.daily").read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    kv = dict(line.split("=", 1) for line in lines if "=" in line)
    if not kv.get("time", "").isdigit():
        return None
    ru = None
    if kv.get("ru_time", "").isdigit() and not kv.get("ru_off"):
        ru = {"at": int(kv["ru_time"]), "nodes": to_int(kv.get("ru_nodes")), "cut": kv.get("ru_cut", "").split(),
              "noinet": kv.get("ru_noinet", "").split(), "down": kv.get("ru_down", "").split()}
    updates = kv.get("updates", "")
    return {"at": int(kv["time"]), "updates": int(updates) if "updates_release" in kv and updates.isdigit() else None,
            "updates_release": kv.get("updates_release", ""), "ru": ru, "ru_off": bool(kv.get("ru_off"))}


def iof_bot_cmd(iof, args, stdin):
    """iof bot <args> -> (вывод, текст ошибки или None). Секреты только в stdin."""
    env = dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8")
    io = {"input": stdin} if stdin is not None else {"stdin": subprocess.DEVNULL}
    try:
        p = subprocess.run([iof, "bot", *args], capture_output=True, timeout=40, env=env, **io)
    except FileNotFoundError:
        return "", f"не найден {iof}"
    except subprocess.TimeoutExpired:
        return "", f"iof bot {args[0]} не уложился в 40 секунд"
    out = p.stdout.decode("utf-8", "replace")
    if p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace").strip().splitlines()
        line = next((s for s in err if s.startswith("Ошибка: ")), err[-1] if err else f"iof завершился с кодом {p.returncode}")
        return out, line.removeprefix("Ошибка: ")
    return out, None


# Терминал на узел со страницы узла: xterm.js в браузере, WebSocket к панели, на сервере ssh на узел
# (для local — оболочка root) в псевдотерминале. Выключен, пока в web.env нет IOF_WEB_TERMINAL=1:
# это root-доступ ко всем узлам из браузера

# Адрес SSH из nodes.conf: [пользователь@]хост[:порт], как его разбирает split_target в iof
TERM_SSH = re.compile(r"^((?:[a-z_][a-z0-9_-]{0,31}@)?[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?$")
# Билет терминала в адресе WebSocket: в журнал панели он не попадает
TICKET_IN_URL = re.compile(r"([?&]t=)[^&\s\"]+")
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
WS_TEXT, WS_BINARY, WS_CLOSE, WS_PING, WS_PONG = 0x1, 0x2, 0x8, 0x9, 0xA


def ws_accept(key):
    """Sec-WebSocket-Accept для ключа из рукопожатия (RFC 6455, 4.2.2)."""
    return base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()


def ws_unmask(data, mask):
    # Кадры от браузера всегда под маской из 4 байт. XOR сразу всего кадра как одного большого числа:
    # цикл по байтам на вставке длинного текста заметно медленнее
    n = len(data)
    if not n:
        return data
    key = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(data, "little") ^ int.from_bytes(key, "little")).to_bytes(n, "little")


class WebSocket:
    """WebSocket поверх соединения обработчика после рукопожатия, ровно то, что нужно терминалу:
    сообщения целиком, ping и close. Отправлять можно из двух потоков сразу."""

    MAX_MESSAGE = 1 << 20

    def __init__(self, rfile, wfile):
        self.rfile, self.wfile = rfile, wfile
        self.lock = threading.Lock()
        self.closed = False

    def read(self, n):
        data = self.rfile.read(n)
        if len(data) < n:
            raise EOFError
        return data

    def recv(self):
        """Следующее сообщение (opcode, байты) или None: соединение закрыто, оборвалось или
        молчит дольше таймаута сокета."""
        opcode, parts, size = None, [], 0
        try:
            while True:
                b1, b2 = self.read(2)
                op, n = b1 & 0x0F, b2 & 0x7F
                if n == 126:
                    n = struct.unpack(">H", self.read(2))[0]
                elif n == 127:
                    n = struct.unpack(">Q", self.read(8))[0]
                size += n
                # Кадр без маски браузер не пришлёт (RFC 6455, 5.1)
                if not b2 & 0x80 or size > self.MAX_MESSAGE:
                    self.close(1002 if not b2 & 0x80 else 1009)
                    return None
                mask = self.read(4)
                payload = ws_unmask(self.read(n), mask)
                # Управляющие кадры могут прийти и между частями сообщения
                if op == WS_CLOSE:
                    self.close()
                    return None
                if op == WS_PING:
                    self.send(WS_PONG, payload)
                    continue
                if op == WS_PONG:
                    continue
                if op:
                    opcode = op
                parts.append(payload)
                if b1 & 0x80:
                    return opcode, b"".join(parts)
        except (EOFError, OSError, struct.error):
            return None

    def send(self, opcode, payload=b""):
        n = len(payload)
        if n < 126:
            head = struct.pack(">BB", 0x80 | opcode, n)
        elif n < 1 << 16:
            head = struct.pack(">BBH", 0x80 | opcode, 126, n)
        else:
            head = struct.pack(">BBQ", 0x80 | opcode, 127, n)
        with self.lock:
            if self.closed:
                return False
            try:
                self.wfile.write(head + payload)
            except OSError:
                self.closed = True
                return False
            if opcode == WS_CLOSE:
                self.closed = True
            return True

    def send_json(self, obj):
        return self.send(WS_TEXT, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def close(self, code=1000):
        self.send(WS_CLOSE, struct.pack(">H", code))


def term_size_ok(cols, rows):
    return isinstance(cols, int) and isinstance(rows, int) and 2 <= cols <= 500 and 2 <= rows <= 200


def set_winsize(fd, cols, rows):
    # Ядро само пришлёт SIGWINCH процессам терминала: ssh передаст новый размер на узел
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(fd, data):
    while data:
        data = data[os.write(fd, data):]


class Terminals:
    """Терминалы со страницы узла. Браузер берёт одноразовый билет запросом POST /api/term (там
    обычная защита панели от CSRF, а на WebSocket браузер свой заголовок поставить не даёт) и с ним
    открывает WebSocket /api/term/ws. От браузера: двоичные сообщения — нажатия клавиш, текстовые —
    JSON resize или ping. К браузеру: двоичные — вывод терминала, текстовое exit — процесс завершился.
    Что набирают в терминале, панель не записывает: в журнал идут только открытие и закрытие."""

    MAX = 4          # терминалов одновременно, вместе с выданными билетами
    TICKET_TTL = 30  # секунд на то, чтобы открыть WebSocket по билету
    ALIVE = 90       # секунд без сообщений от браузера (ping он шлёт раз в 25 с): связь пропала

    def __init__(self, enabled, ssh_key):
        self.enabled = enabled
        self.ssh_key = ssh_key
        self.lock = threading.Lock()
        self.tickets = {}
        self.active = 0
        self.connections = {}

    def issue(self, name, ssh, cols, rows, scope, token):
        """Билет на терминал узла. ValueError с текстом для страницы."""
        if ssh != "local" and not TERM_SSH.match(ssh):
            raise ValueError(f"у узла {name} в nodes.conf непонятный адрес SSH: {ssh}")
        now = time.time()
        with self.lock:
            self.tickets = {t: s for t, s in self.tickets.items() if s["expires"] > now}
            if self.active + len(self.tickets) >= self.MAX:
                raise ValueError(f"открыто уже {self.MAX} терминала, закрой лишний")
            ticket = secrets.token_urlsafe(24)
            self.tickets[ticket] = {"name": name, "ssh": ssh, "cols": cols, "rows": rows,
                                    "expires": now + self.TICKET_TTL, "scope": scope, "token": token}
        return ticket

    def take(self, ticket, scope, token, sock, authorized):
        """Билет погашается сразу, повторно по нему не войти."""
        with self.lock:
            s = self.tickets.get(ticket)
            if (s is None or s["expires"] < time.time() or s["scope"] != scope
                    or s["token"] != token or not authorized()):
                return None
            del self.tickets[ticket]
            self.active += 1
            self.connections[sock] = s
            return s

    def release(self, sock):
        with self.lock:
            self.connections.pop(sock, None)
            self.active -= 1

    def revoke(self, valid):
        with self.lock:
            now = time.time()
            self.tickets = {t: s for t, s in self.tickets.items() if s["expires"] > now and valid(s)}
            for sock, s in self.connections.items():
                if valid(s):
                    continue
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

    def command(self, s, pw):
        """argv терминала: ssh с ключом iof и теми же настройками, что ssh_cmd в iof, или оболочка root."""
        if s["ssh"] == "local":
            cmd = [pw.pw_shell or "/bin/bash", "-l"]
        else:
            target, port = TERM_SSH.match(s["ssh"]).groups()
            cmd = ["ssh", "-t", "-i", self.ssh_key, "-p", port or "22",
                   "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15",
                   "-o", "StrictHostKeyChecking=accept-new", "-o", "LogLevel=ERROR", "--", target]
        # setsid -c: своя сессия, и псевдотерминал становится управляющим, иначе в оболочке
        # нет job control, а размер окна не доходит до программ
        cmd = ["setsid", "-c", *cmd]
        # Под systemd терминал уходит в свой scope: при перезапуске панели (iof update) запущенное
        # из терминала через nohup или tmux останется жить, как после закрытия окна PuTTY
        if os.environ.get("INVOCATION_ID") and shutil.which("systemd-run"):
            unit = re.sub(r"[^A-Za-z0-9_.-]", "_", s["name"])
            cmd = ["systemd-run", "--scope", "--quiet", "--collect",
                   f"--unit=iof-term-{unit}-{secrets.token_hex(3)}", *cmd]
        return cmd

    @staticmethod
    def environment(pw):
        # Окружение с нуля: служебные настройки из web.env в оболочку не передаём
        return {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "HOME": pw.pw_dir, "USER": pw.pw_name, "LOGNAME": pw.pw_name, "SHELL": pw.pw_shell or "/bin/bash",
                "TERM": "xterm-256color", "COLORTERM": "truecolor", "LANG": "C.UTF-8"}

    def run(self, s, ws, sock):
        """Терминал по билету s поверх WebSocket ws, пока его не закроет одна из сторон."""
        try:
            self.session(s, ws, sock)
        finally:
            self.release(sock)

    def session(self, s, ws, sock):
        pw = pwd.getpwuid(os.getuid())
        master, slave = os.openpty()
        try:
            try:
                set_winsize(master, s["cols"], s["rows"])
                # IUTF8: стирание кириллицы символами, а не байтами; ssh передаст это и на узел
                attrs = termios.tcgetattr(slave)
                attrs[0] |= getattr(termios, "IUTF8", 0)
                termios.tcsetattr(slave, termios.TCSANOW, attrs)
                proc = subprocess.Popen(self.command(s, pw), stdin=slave, stdout=slave, stderr=slave,
                                        env=self.environment(pw), cwd=pw.pw_dir)
            finally:
                os.close(slave)
        except OSError as e:
            os.close(master)
            ws.send_json({"type": "exit", "error": f"не удалось запустить терминал: {e}"})
            ws.close(1011)
            return

        started = time.time()
        log(f"терминал {s['name']} ({s['ssh']}): открыт")
        stopped = threading.Event()
        reader = threading.Thread(target=self.pump, args=(master, proc, ws, sock, stopped), daemon=True)
        reader.start()
        sock.settimeout(self.ALIVE)
        try:
            while True:
                msg = ws.recv()
                if msg is None:
                    break
                op, data = msg
                if op == WS_BINARY:
                    write_all(master, data)
                elif op == WS_TEXT:
                    self.control(master, data)
        except OSError:
            pass
        finally:
            stopped.set()
            self.stop(proc)
            reader.join(5)
            os.close(master)
            log(f"терминал {s['name']}: закрыт через {int(time.time() - started)} с, код {proc.returncode}")

    @staticmethod
    def pump(master, proc, ws, sock, stopped):
        """Вывод терминала в браузер. Когда процесс закрыл терминал, сообщает код выхода и закрывает
        WebSocket; если браузер не ответил на close, будит чтение в обработчике."""
        while True:
            try:
                data = os.read(master, 65536)
            except OSError:  # EIO: терминал закрыли все процессы на той стороне
                break
            if not data or not ws.send(WS_BINARY, data):
                break
        if stopped.is_set():
            return
        try:
            code = proc.wait(5)
        except subprocess.TimeoutExpired:
            code = None
        ws.send_json({"type": "exit", "code": code})
        ws.close()
        if not stopped.wait(3):
            try:
                sock.shutdown(socket.SHUT_RD)
            except OSError:
                pass

    @staticmethod
    def control(master, data):
        # ping ничего не делает: любое сообщение и так продлевает ALIVE
        try:
            msg = json.loads(data.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return
        if isinstance(msg, dict) and msg.get("type") == "resize" and term_size_ok(msg.get("cols"), msg.get("rows")):
            set_winsize(master, msg["cols"], msg["rows"])

    @staticmethod
    def stop(proc):
        """Как закрытие окна PuTTY: SIGHUP процессам терминала, через 3 секунды SIGKILL."""
        for sig, wait in ((signal.SIGHUP, 3), (signal.SIGKILL, 2)):
            if proc.poll() is not None:
                return
            try:
                os.killpg(proc.pid, sig)
            except OSError:
                proc.send_signal(sig)
            try:
                proc.wait(wait)
                return
            except subprocess.TimeoutExpired:
                pass


# Данные страниц. Их же показывает Telegram-бот (BotViews): один разбор на панель и бота

def node_view(srv, name, force):
    """Страница узла: его состояние из общего опроса, строка nodes.conf, ретрансляторы с ним
    и есть ли в группах Hysteria2 ссылка на него. Ссылки (в них пароль) не отдаются."""
    base = srv.base
    rows = read_conf(base / "nodes.conf", 4)
    migrate = read_migrate(base)
    controller = name == controller_name(rows, migrate)
    if name == CONTROLLER_NAME and controller:
        data, node = dedicated_controller(srv, force)
        return dict(data, generated_at=time.time(), name=name, conf=None, node=node,
                    controller=True, terminal=srv.terms.enabled, migrate=migrate)
    data = srv.cache.get(force)
    nodes = data.pop("nodes")
    conf = next(({"name": n, "addr": a, "ssh": s or "local", "title": t or n}
                 for n, a, s, t in rows if n == name), None)
    title = conf["title"] if conf else name
    groups = [{"name": g["name"], "label": g["label"], "created": g["created"],
               "has_link": any(not link["relay"] and link["node"] == title for link in g["links"])}
              for g in read_hy2_groups(base)]
    data.update({
        "generated_at": time.time(),
        "name": name,
        "conf": conf,
        "controller": controller,
        "node": next((n for n in nodes if n["name"] == name), None),
        "relays": [r for r in read_relays(base) if name in (r["node"], r["via"])],
        "hy2_groups": groups,
        "hy2_template": template_path(srv).is_file(),
        "busy": srv.jobs.busy(),
        "terminal": srv.terms.enabled,
        "migrate": migrate,
    })
    return data


def service_view(srv, fetch):
    """Страница «Сервис»: версия, клон, Telegram и cron от iof, итог iof check и логи ночного
    обслуживания из файлов. fetch: ещё и проверка последнего опубликованного релиза."""
    base = srv.base
    info, error = iof_api(srv.iof, ["api", "service"], 20)
    data = {
        "version": info.get("version", ""),
        "revision": info.get("revision", ""),
        "update_busy": info.get("update_busy") == "yes",
        "src": info.get("src", ""),
        "src_version": info.get("src_version", ""),
        "tg": info.get("tg") == "yes",
        "bot": bot_notify(base),
        "cron": info.get("cron", []),
        "error": error,
        "check": read_check(base),
        "daily": read_daily(base),
        "nightly": read_service_run(NIGHTLY_RUN_LOG),
        "nightly_local": read_nightly_local(NIGHTLY_LOG),
        "reach": read_service_run(iof_cron.REACH_LOG, "Итог:"),
        "update_log": read_update_log(UPDATE_LOG),
        "busy": srv.jobs.busy(),
        "migrate": read_migrate(base),
    }
    if fetch:
        upd, err = iof_api(srv.iof, ["api", "updates"], 60)
        data["updates"] = {
            "error": err,
            "release": upd.get("release", ""),
            "available": upd.get("available") == "yes",
            "commits": [dict(zip(("hash", "date", "subject"), c.split("\t", 2))) for c in upd.get("commit", [])],
            "installed_channel": upd.get("installed_channel", "unknown"),
            "channels": {
                channel: {
                    "tag": upd.get(f"{channel}_release", ""),
                    "revision": upd.get(f"{channel}_commit", ""),
                    "state": upd.get(f"{channel}_state", "missing"),
                    "commits": [dict(zip(("hash", "date", "subject"), c.split("\t", 2)))
                                for c in upd.get(f"{channel}_commit_log", [])],
                } for channel in ("stable", "test")
            },
        }
    return data


def security_view(srv):
    """Страница «Безопасность»: последние проверки iof audit по блокам и узлам, справочник проверок,
    история запусков. Узлы не опрашиваются: проверку запускает POST /api/security."""
    data, error = iof_json(srv.iof, ["api", "audit"], 20)
    data.update({
        "error": error,
        "busy": srv.jobs.busy(),
        "migrate": read_migrate(srv.base),
        "probe_state": srv.probes.state(),
        "bot": bot_notify(srv.base),
    })
    return data


class BotViews:
    """Данные страниц для Telegram-бота (iof_bot.Bot, параметр views): модуль бота не импортирует
    iof-web.py (дефис в имени), а читает всё через этот объект. Ссылки Hysteria2 (в них пароль)
    отдаёт только hy2_links: у групп из hy2() только число ссылок и узлы."""

    def __init__(self, srv):
        self.srv = srv

    def nodes(self):
        """Узлы из nodes.conf без опроса: [{name, addr, title}]."""
        return [{"name": n, "addr": a, "title": t or n} for n, a, _, t in read_conf(self.srv.base / "nodes.conf", 4)]

    def node(self, name, force=False):
        return node_view(self.srv, name, force)

    def service(self, fetch=False):
        return service_view(self.srv, fetch)

    def audit(self):
        return security_view(self.srv)

    def hy2(self):
        """Группы ссылок: {name, label, created, hop, links: [{node, relay, hop}]}, без самих ссылок."""
        return [dict({k: g[k] for k in ("name", "label", "created", "hop")},
                     links=[{k: link[k] for k in ("node", "relay", "hop")} for link in g["links"]])
                for g in read_hy2_groups(self.srv.base)]

    def hy2_links(self, name):
        """Ссылки группы с паролями — только для сообщений админу: {label, links: [{node, relay, url}]}
        или None, если группы нет."""
        g = next((g for g in read_hy2_groups(self.srv.base) if g["name"] == name), None)
        if g is None:
            return None
        return {"label": g["label"], "links": [{k: link[k] for k in ("node", "relay", "url")} for link in g["links"]]}

    @staticmethod
    def qr_png(text):
        return qr_png(text, "L")

    def migrate(self):
        return read_migrate(self.srv.base)


class BotActions:
    """Действия Telegram-бота (параметр actions): шаги задач собирает action_steps, как для кнопок
    панели, с теми же проверками, в том числе запретом при переносе. Задачу в Jobs бот ставит сам,
    вид bot. Удаление узлов, перенос, iof update, блок-лист и смену портов бот не делает."""

    KINDS = ("hy2", "node", "audit", "check")

    def __init__(self, srv):
        self.srv = srv

    def plan(self, kind, body):
        """(kind из KINDS, тело запроса как у страницы) -> (заголовок задачи, шаги). ValueError — почему нельзя."""
        if kind not in self.KINDS:
            raise ValueError("неизвестное действие")
        if kind == "node" and body.get("action") != "restart_hy2":
            raise ValueError("из бота с узлом можно только перезапустить Hysteria2")
        if kind == "audit" and body.get("action") is not None:
            raise ValueError("смена портов и блок-лист — только в панели")
        _, title, steps = action_steps(self.srv, kind, body)
        return title, steps


def log(text):
    sys.stderr.write(text + "\n")
    sys.stderr.flush()


# HTTP

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
HOST_HEADER = re.compile(r"(\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]{0,252})(?::([0-9]{1,5}))?")
PUBLIC_FILES = {"/login.html", "/login.js", "/common.js", "/app.css", "/favicon.svg", "/logo-panel.svg"}
SESSION_COOKIE = "iof_session"


class LoginLimit:
    """Общий лимит внешнего входа для всех имён и IP панели."""

    def __init__(self):
        self.lock = threading.Lock()
        self.allowed = 10
        self.updated = time.monotonic()

    def take(self):
        with self.lock:
            now = time.monotonic()
            self.allowed = min(10, self.allowed + (now - self.updated) / 6)
            self.updated = now
            if self.allowed < 1:
                return False
            self.allowed -= 1
            return True


class PanelServer(ThreadingHTTPServer):
    def service_actions(self):
        # Вход проверяется по файлу на каждом запросе. Здесь закрываем уже открытые сокеты
        # после локального сброса или истечения сеанса, не перезапуская панель и её задачи.
        if not (self.terms.active or self.terms.tickets):
            return
        try:
            cfg = self.auth.read()
        except OSError:
            cfg = None
        self.terms.revoke(lambda s: cfg is not None and self.auth.valid(cfg, s["scope"], s["token"]))


class Handler(BaseHTTPRequestHandler):
    server_version = "iof-web"
    sys_version = ""

    def do_GET(self):
        route = self.route()
        if route is None:
            return
        path, query = route
        if path == STATUS_DATA:
            return self.send_json(self.server.public_status.view())
        if path in STATUS_FILES:
            return self.static(*STATUS_FILES[path])
        if path in PUBLIC_FILES:
            return self.static(*STATIC_FILES[path])
        if path == "/api/term/ws":
            return self.term_ws(query.get("t", ""))
        # Скрипт проверки с ПК тоже по одноразовому билету: его забирает PowerShell без пароля панели
        if path == "/api/probe/script":
            return self.probe_script(query.get("t", ""))
        if not self.authorized():
            if path in STATIC_FILES and STATIC_FILES[path][0].endswith(".html"):
                return self.redirect(self.prefix + "/login.html")
            self.auth_required()
            return
        force = query.get("force") == "1"
        if path == "/api/setup":
            return self.send_json(setup_view(self.server))
        if path == "/api/dashboard":
            return self.dashboard(force)
        if path == "/api/hy2":
            return self.hy2(force)
        if path == "/api/hy2/qr":
            return self.hy2_qr(query.get("g", ""), query.get("i", ""))
        if path == "/api/awg":
            data = self.server.cache.get(force)
            data.update(clients=read_awg_clients(self.server.base), migrate=read_migrate(self.server.base))
            return self.send_json(data)
        if path == "/api/awg/keys":
            try:
                return self.send_json({"links": read_awg_keys(self.server.base, query.get("name", ""))})
            except ValueError as e:
                return self.send_json({"error": str(e)}, HTTPStatus.NOT_FOUND)
        if path == "/api/nodes/add-info":
            return self.add_info()
        if path == "/api/nodes/countries":
            rows = read_conf(self.server.base / "nodes.conf", 4)
            return self.send_json(self.server.countries.get(addr for _, addr, _, _ in rows if addr))
        if path == "/api/migrate":
            return self.migrate_info()
        if path == "/api/node":
            return self.node_info(query.get("n", ""), force)
        if path == "/api/service":
            return self.service_info(query.get("fetch") == "1")
        if path == "/api/service/schedule":
            return self.send_json(iof_cron.view())
        if path == "/api/service/cron-log":
            return self.send_json(iof_cron.journal(tail_lines))
        if path == "/api/security":
            return self.security_info()
        if path == "/api/probe":
            return self.send_json(self.server.probes.state())
        if path == "/api/bot":
            return self.send_json(self.bot_info())
        if path == "/api/jobs":
            return self.send_json({"jobs": self.server.jobs.list()})
        if path in STATIC_FILES:
            return self.static(*STATIC_FILES[path])
        self.send_json({"error": "не найдено"}, HTTPStatus.NOT_FOUND)

    def do_POST(self):
        route = self.route()
        if route is None:
            return
        path, query = route
        if path in STATUS_ROUTES:
            return self.send_json({"error": "разрешено только чтение"}, HTTPStatus.METHOD_NOT_ALLOWED,
                                  extra={"Allow": "GET, HEAD"})
        if not self.same_origin(require_origin=path in ("/api/login", "/api/password")):
            return
        # Отчёт скрипта с ПК: вместо пароля панели одноразовый билет, остальная защита как у всех POST
        if path == "/api/probe/result":
            return self.probe_result(query.get("t", ""))
        if path == "/api/login":
            body = self.read_json()
            if body is not None:
                self.login(body)
            return
        if not self.authorized():
            return self.auth_required()
        if path not in ("/api/nodes", "/api/migrate", "/api/hy2", "/api/awg", "/api/node", "/api/service", "/api/security",
                        "/api/term", "/api/probe", "/api/bot", "/api/setup", "/api/password", "/api/service/schedule",
                        "/api/check", "/api/relays", "/api/node/note"):
            return self.send_json({"error": "не найдено"}, HTTPStatus.NOT_FOUND)
        body = self.read_json()
        if body is None:
            return
        if path == "/api/term":
            return self.term_ticket(body)
        if path == "/api/probe":
            return self.probe_action(body)
        if path == "/api/bot":
            return self.bot_action(body)
        if path == "/api/password":
            return self.change_password(body)
        if path == "/api/service/schedule":
            return self.save_schedule(body)
        if path == "/api/node/note":
            return self.save_node_note(body)
        try:
            kind, title, steps = self.job_for(path, body)
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        job = self.server.jobs.start(title, steps, kind)
        if job is None:
            return self.send_json({"error": "уже идёт другая задача, дождись её окончания"}, HTTPStatus.CONFLICT)
        self.send_json({"job": job["id"]}, HTTPStatus.ACCEPTED)

    def do_HEAD(self):
        if self.path.partition("?")[0] in STATUS_ROUTES:
            return self.do_GET()
        self.send_error(HTTPStatus.NOT_IMPLEMENTED)

    def save_node_note(self, body):
        try:
            note = write_node_note(self.server.base, body.get("name"), body.get("note"))
        except BlockingIOError:
            return self.send_json({"error": "Идёт настройка или перенос. Повтори после завершения."}, HTTPStatus.CONFLICT)
        except ValueError as e:
            message = "Заметка содержит недопустимый текст." if isinstance(e, UnicodeError) else str(e)
            return self.send_json({"error": message}, HTTPStatus.BAD_REQUEST)
        except LookupError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.NOT_FOUND)
        except OSError:
            return self.send_json({"error": "Не удалось записать заметку."}, HTTPStatus.SERVICE_UNAVAILABLE)
        self.send_json({"note": note})

    def save_schedule(self, body):
        base = self.server.base
        try:
            base.mkdir(mode=0o700, parents=True, exist_ok=True)
            with (base / "setup.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                if read_migrate(base):
                    raise ValueError("Расписание можно изменить после завершения переноса управления.")
                if "action" in body:
                    iof_cron.change(body)
                else:
                    iof_cron.save(body)
        except BlockingIOError:
            return self.send_json({"error": "Идёт настройка или перенос. Повтори после завершения."}, HTTPStatus.CONFLICT)
        except iof_cron.CronChanged as e:
            return self.send_json({"error": str(e)}, HTTPStatus.CONFLICT)
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        except (OSError, subprocess.SubprocessError) as e:
            return self.send_json({"error": f"Не удалось сохранить расписание: {e}"}, HTTPStatus.SERVICE_UNAVAILABLE)
        self.send_json(iof_cron.view())

    def job_for(self, path, body):
        """POST -> (вид задачи, заголовок, шаги). ValueError с текстом для страницы."""
        srv = self.server
        migrate = read_migrate(srv.base)
        if path == "/api/check":
            return ("check", *panel_check_steps(srv.iof, body, read_conf(srv.base / "nodes.conf", 4)))
        if path == "/api/relays":
            return ("relay", *panel_relay_steps(srv.iof, body, read_conf(srv.base / "nodes.conf", 4),
                                               read_relays(srv.base), migrate))
        if path == "/api/setup":
            not_migrating(migrate)
            return ("setup", *setup_steps(srv.iof, body))
        if path == "/api/nodes":
            not_migrating(migrate)
            title, steps = node_add_steps(srv.iof, body, self.node_names())
            if body.get("install_hy2") and not template_path(srv).is_file():
                raise ValueError(f"нет шаблона {template_path(srv)} для установки Hysteria2")
            return "node", title, steps
        if path == "/api/migrate":
            return ("migrate", *migrate_steps(srv.iof, body, migrate))
        if path == "/api/awg":
            return ("awg", *awg_steps(srv.iof, body, read_awg_clients(srv.base), migrate))
        kind = {"/api/hy2": "hy2", "/api/node": "node", "/api/security": "audit"}.get(path)
        if kind:
            return action_steps(srv, kind, body)
        return ("service", *service_steps(srv.iof, body))

    def route(self):
        # Внешний HTTPS-прокси заменяет X-IOF-HTTPS. Имена по-прежнему проверяем по Host.
        values = self.headers.get_all("Host", [])
        host = HOST_HEADER.fullmatch(values[0].lower()) if len(values) == 1 else None
        name = host[1].strip("[]") if host else ""
        port = int(host[2]) if host and host[2] else None
        if name not in self.server.hosts or (port is not None and not 1 <= port <= 65535):
            self.send_json({"error": "неизвестный Host, см. IOF_WEB_HOSTS"}, HTTPStatus.FORBIDDEN)
            return None
        self.secure = name not in LOCAL_HOSTS
        if self.secure != (self.headers.get("X-IOF-HTTPS") == "1"):
            self.send_json({"error": "неверный способ подключения к панели"}, HTTPStatus.FORBIDDEN)
            return None
        scheme, default_port = ("https", 443) if self.secure else ("http", 80)
        authority = host[1] + (f":{port}" if port and port != default_port else "")
        self.origin = f"{scheme}://{authority}"
        path, _, query = self.path.partition("?")
        if path in STATUS_ROUTES:
            return path, {}
        if path == "/admin" and self.command == "GET":
            self.redirect("/admin/")
            return None
        self.prefix = "/admin" if path.startswith("/admin/") else ""
        if not self.prefix and (self.secure or not path.startswith("/")):
            self.send_json({"error": "не найдено"}, HTTPStatus.NOT_FOUND)
            return None
        path = path.removeprefix(self.prefix)
        if path in STATUS_ROUTES:
            self.send_json({"error": "не найдено"}, HTTPStatus.NOT_FOUND)
            return None
        return path, {k: v[0] for k, v in parse_qs(query).items()}

    # Защита от CSRF: менять что-то можно только со страниц самой панели. Свой заголовок
    # браузер не даст отправить с чужого сайта без preflight, а на него сервер не отвечает
    def same_origin(self, require_origin):
        origin = self.headers.get("Origin")
        ok = (self.headers.get("X-IOF-Request") == "1"
              and self.headers.get_content_type() == "application/json"
              and (origin == self.origin or (origin is None and not require_origin)))
        if not ok:
            self.send_json({"error": "запрос не со страницы панели"}, HTTPStatus.FORBIDDEN)
        return ok

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if not 0 < length <= 65536:
            self.send_json({"error": "пустой или слишком большой запрос"}, HTTPStatus.BAD_REQUEST)
            return None
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            body = None
        if not isinstance(body, dict):
            self.send_json({"error": "нужен JSON-объект"}, HTTPStatus.BAD_REQUEST)
            return None
        return body

    def node_names(self):
        return {r[0] for r in read_conf(self.server.base / "nodes.conf", 4)}

    def pubkey(self):
        try:
            return self.server.ssh_pub.read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    def add_info(self):
        self.send_json({
            "nodes": sorted(self.node_names()),
            "pubkey": self.pubkey(),
            "hy2_template": template_path(self.server).is_file(),
            "busy": self.server.jobs.busy(),
            "migrate": read_migrate(self.server.base),
        })

    # Справка для страницы «Перенос»: состояние переноса и адрес этого сервера как узла,
    # по нему новый сервер будет заходить сюда, если в форме не указано другое
    def migrate_info(self):
        nodes = read_conf(self.server.base / "nodes.conf", 4)
        local = [addr for _, addr, ssh, _ in nodes if (ssh or "local") == "local"]
        self.send_json({
            "migrate": read_migrate(self.server.base),
            "self_addr": local[0] if local else "",
            "nodes": len(nodes),
            "pubkey": self.pubkey(),
            "busy": self.server.jobs.busy(),
        })

    def session_token(self):
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get(SESSION_COOKIE)
            return cookie.value if cookie else ""
        except CookieError:
            return ""

    def authorized(self):
        token = self.session_token()
        if not token:
            return False
        auth = self.server.auth
        try:
            return auth.valid(auth.read(), self.origin, token)
        except OSError:
            return False

    def auth_required(self):
        self.send_json({"error": "Войдите в панель."}, HTTPStatus.UNAUTHORIZED)

    def cookie(self, token, age):
        path = "/admin/" if self.secure else "/"
        return (f"{SESSION_COOKIE}={token}; Path={path}; Max-Age={age}; HttpOnly; SameSite=Strict"
                + ("; Secure" if self.secure else ""))

    def login(self, body):
        if not self.server.login_limits[self.secure].take():
            return self.send_json({"error": "Слишком много попыток. Повторите через несколько секунд."},
                                  HTTPStatus.TOO_MANY_REQUESTS)
        auth = self.server.auth
        try:
            cfg = auth.read()
        except OSError:
            return self.send_json({"error": "Учётные данные панели недоступны."}, HTTPStatus.SERVICE_UNAVAILABLE)
        if not auth.verify(cfg, body.get("password")) or body.get("login") != cfg["login"]:
            return self.send_json({"error": "Неверный логин или пароль."}, HTTPStatus.UNAUTHORIZED)
        token = auth.issue(cfg, self.origin)
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie(token, SESSION_TTL)})

    def change_password(self, body):
        try:
            not_migrating(read_migrate(self.server.base))
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.CONFLICT)
        password = body.get("password")
        if not password_ok(password):
            return self.send_json({"error": "Введите новый пароль длиной до 1024 символов."}, HTTPStatus.BAD_REQUEST)
        if password != body.get("confirmation"):
            return self.send_json({"error": "Пароли не совпадают."}, HTTPStatus.BAD_REQUEST)
        try:
            error = self.server.auth.change(self.origin, self.session_token(), body.get("current"), password)
        except OSError:
            return self.send_json({"error": "Не удалось сохранить пароль."}, HTTPStatus.SERVICE_UNAVAILABLE)
        if error:
            return self.send_json({"error": error}, HTTPStatus.BAD_REQUEST)
        self.server.service_actions()
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie("", 0)})

    def dashboard(self, force):
        base = self.server.base
        data = self.server.cache.get(force)
        migrate = read_migrate(base)
        data.update({
            "generated_at": time.time(),
            "nodes": dashboard_nodes(self.server, data["nodes"], migrate, force),
            "relays": read_relays(base),
            "hy2_groups": [g for g in read_index(base / "hy2" / "index.tsv") if SAFE_NAME.match(g["name"])],
            "awg_clients": read_awg_clients(base),
            "migrate": migrate,
        })
        self.send_json(data)

    def hy2(self, force):
        data = self.server.cache.get(force)
        data.update({
            "generated_at": time.time(),
            "groups": read_hy2_groups(self.server.base),
            "qr": shutil.which("qrencode") is not None,
            "migrate": read_migrate(self.server.base),
        })
        self.send_json(data)

    def node_info(self, name, force):
        data = node_view(self.server, name, force)
        if data.get("conf") or (data.get("node") or {}).get("dedicated"):
            data["note"] = read_node_note(self.server.base, name)
        self.send_json(data)

    # POST /api/term {name, cols, rows}: одноразовый билет на WebSocket терминала узла
    def term_ticket(self, body):
        terms = self.server.terms
        if not terms.enabled:
            return self.send_json({"error": "терминал выключен: добавь IOF_WEB_TERMINAL=1 в /root/iof/web.env "
                                            "и перезапусти панель: sudo systemctl restart iof-web"}, HTTPStatus.FORBIDDEN)
        try:
            name = text_field(body, "name", 40)
            base = self.server.base
            rows = read_conf(base / "nodes.conf", 4)
            if name == CONTROLLER_NAME and name == controller_name(rows, read_migrate(base)):
                ssh = "local"
            else:
                row = next((r for r in rows if r[0] == name), None)
                if row is None:
                    raise ValueError(f"узла {name} нет в nodes.conf")
                ssh = row[2] or "local"
            if not term_size_ok(body.get("cols"), body.get("rows")):
                raise ValueError("размер терминала: cols от 2 до 500, rows от 2 до 200")
            ticket = terms.issue(name, ssh, body["cols"], body["rows"], self.origin, self.session_token())
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        self.send_json({"ticket": ticket})

    # GET /api/term/ws?t=<билет>: рукопожатие WebSocket, затем терминал до закрытия. Origin браузер
    # ставит на WebSocket всегда, по нему отсекаются чужие сайты
    def term_ws(self, ticket):
        origin = self.headers.get("Origin")
        if origin != self.origin:
            return self.send_json({"error": "запрос не со страницы панели"}, HTTPStatus.FORBIDDEN)
        key = self.headers.get("Sec-WebSocket-Key", "")
        if (self.headers.get("Upgrade", "").lower() != "websocket"
                or self.headers.get("Sec-WebSocket-Version") != "13" or len(key) != 24):
            return self.send_json({"error": "здесь только WebSocket"}, HTTPStatus.BAD_REQUEST)
        session = self.server.terms.take(ticket, self.origin, self.session_token(), self.connection, self.authorized)
        if session is None:
            return self.send_json({"error": "билет терминала неверный или устарел"}, HTTPStatus.FORBIDDEN)
        self.close_connection = True
        try:
            self.wfile.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                              f"Sec-WebSocket-Accept: {ws_accept(key)}\r\n\r\n").encode())
        except OSError:
            self.server.terms.release(self.connection)
            return
        self.log_request(101)
        self.server.terms.run(session, WebSocket(self.rfile, self.wfile), self.connection)

    def service_info(self, fetch):
        self.send_json(service_view(self.server, fetch))

    def security_info(self):
        self.send_json(security_view(self.server))

    # Страница «Телеграм бот»: bot.json без хэшей приглашений (только начало), есть ли токен (сам токен
    # не отдаётся), состояние бота и ход переноса. thread = None — модуль бота не загрузился
    def bot_info(self):
        srv = self.server
        cfg, error = read_bot(srv.base)
        try:
            token = (srv.base / "bot.token").stat().st_size > 0
        except OSError:
            token = False
        servers = bot_servers(srv.base)
        route = srv.bot.route if srv.bot else ""
        current = next((s for s in servers if s["route"] == route), {"name": None, "title": "Узел вне списка"})
        return {
            "config": cfg,
            "config_error": error,
            "token": token,
            "thread": srv.bot.state() if srv.bot else None,
            "thread_error": None if srv.bot else srv.bot_error,
            "tz": time.strftime("%z"),
            "now": time.time(),
            "migrate": read_migrate(srv.base),
            "server": {"name": current["name"], "title": current["title"]},
            "servers": [{k: s[k] for k in ("name", "title")} for s in servers],
            "move": srv.bot.progress if srv.bot else None,
        }

    # POST /api/bot {action, ...}: iof bot сразу, без очереди задач. Ответ — первая строка вывода iof
    # и свежее состояние страницы, на invite ещё код приглашения: единственный раз, больше его нигде нет
    def bot_action(self, body):
        srv = self.server
        try:
            not_migrating(read_migrate(srv.base))
            if body.get("action") == "move":
                if not srv.bot:
                    raise ValueError("Модуль бота недоступен")
                target = next((s for s in bot_servers(srv.base) if s["name"] == body.get("server")), None)
                if target is None:
                    raise ValueError("Выбери сервер из списка")
                route = target["route"]
                srv.bot.submit(route, target["title"],
                               lambda: any(s["route"] == route for s in bot_servers(srv.base)))
                return self.send_json({"bot": self.bot_info()}, HTTPStatus.ACCEPTED)
            if srv.bot and srv.bot.progress and srv.bot.progress["running"]:
                raise ValueError("Дождись окончания переноса бота")
            args, stdin, secret = bot_args(body)
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        out, error = iof_bot_cmd(srv.iof, args, stdin)
        if secret:
            out, error = out.replace(secret, "***"), error and error.replace(secret, "***")
        # В журнал только команда: токен уходит в iof через stdin, код приглашения приходит в stdout
        what = "iof bot " + " ".join(args) + (" (удалить токен)" if args == ["token"] and not secret else "")
        log(f"бот: из панели {what}" + (f": {error}" if error else ""))
        if error:
            return self.send_json({"error": error, "bot": self.bot_info()}, HTTPStatus.BAD_REQUEST)
        data = {"message": next((s.strip() for s in out.splitlines() if s.strip()), "Готово"), "bot": self.bot_info()}
        if args[0] == "invite" and args[1] in BOT_ROLES:
            m = BOT_CODE.search(out)
            if not m:
                return self.send_json({"error": "iof bot invite не напечатал код: обнови iof, sudo iof update",
                                       "bot": data["bot"]}, HTTPStatus.INTERNAL_SERVER_ERROR)
            code, cfg = m.group(0), data["bot"]["config"] or {}
            prefix = hashlib.sha256(code.encode()).hexdigest()[:BOT_HASH]
            inv = next((i for i in cfg.get("invites", []) if i["hash"] == prefix), None)
            data["message"] = "Приглашение создано"
            data["invite"] = {"code": code, "role": args[1], "hash": prefix, "expires": inv["expires"] if inv else None,
                              "link": f"https://t.me/{cfg['username']}?start={code}" if cfg.get("username") else None}
        self.send_json(data)

    # POST /api/probe {action: start, nodes} — мишени и билет для ПК; {action: cancel} — остановить.
    def probe_action(self, body):
        srv = self.server
        action, ticket = body.get("action"), None
        try:
            not_migrating(read_migrate(srv.base))
            if action == "start":
                names = body.get("nodes") or []
                if not isinstance(names, list) or len(names) > 500 or not all(isinstance(n, str) for n in names):
                    raise ValueError("узлы: список имён")
                known = self.node_names()
                bad = next((n for n in names if n not in known or n == "all"), None)
                if bad is not None:
                    raise ValueError(f"узла {bad} нет в nodes.conf")
                if srv.probes.active():
                    raise ValueError("проверка с ПК уже идёт: дождись отчёта или останови её")
                args = ["audit", "probe", "start"]
                if names:
                    args = ["-n", ",".join(names), *args]
                title, steps = "Проверка с ПК: запуск мишеней", [step(srv.iof, *args)]
            elif action == "cancel":
                title, steps = "Проверка с ПК: остановка мишеней", [step(srv.iof, "audit", "probe", "stop")]
            else:
                raise ValueError("неизвестное действие")
        except ValueError as e:
            return self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        job = srv.jobs.start(title, steps, "probe")
        if job is None:
            return self.send_json({"error": "уже идёт другая задача, дождись её окончания"}, HTTPStatus.CONFLICT)
        if action == "start":
            ticket = srv.probes.begin(self.origin + self.prefix, job["id"])
        else:
            srv.probes.cancel()
        self.send_json({"job": job["id"], "ticket": ticket}, HTTPStatus.ACCEPTED)

    # GET /api/probe/script?t=<билет>: probe.ps1 с данными этой проверки, один раз
    def probe_script(self, ticket):
        got = self.server.probes.take_script(ticket)
        if isinstance(got, tuple):
            return self.send_json({"error": got[1]}, got[0])
        self.send_body(got.encode("utf-8"), "text/plain; charset=utf-8", "no-store",
                       extra={"Content-Disposition": 'attachment; filename="iof-probe.ps1"'})

    # POST /api/probe/result?t=<билет>: сырой отчёт probe.ps1, один раз, до MAX_REPORT байт
    def probe_result(self, ticket):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if not 0 < length <= Probes.MAX_REPORT:
            return self.send_json({"error": "пустой или слишком большой отчёт"}, HTTPStatus.BAD_REQUEST)
        try:
            report = json.loads(self.rfile.read(length).decode("utf-8-sig"))
        except (ValueError, UnicodeDecodeError):
            report = None
        if not isinstance(report, dict):
            return self.send_json({"error": "нужен JSON-объект"}, HTTPStatus.BAD_REQUEST)
        error = self.server.probes.accept(ticket, report)
        if error:
            return self.send_json({"error": error}, HTTPStatus.FORBIDDEN)
        self.server.probes.kick(self.server.jobs, self.server.iof)
        self.send_json({"ok": True}, HTTPStatus.ACCEPTED)

    # QR одной ссылки (i = номер строки) или всей группы (i = all), как iof hy2 show
    def hy2_qr(self, name, index):
        base = self.server.base
        known = {g["name"] for g in read_index(base / "hy2" / "index.tsv")}
        path = hy2_group_file(base, name) if name in known else None
        links = read_hy2_links(path) if path else []
        if index == "all" and links:
            text, level = "\n".join(links), "L"
        elif index.isdigit() and int(index) < len(links):
            text, level = links[int(index)], "M"
        else:
            return self.send_json({"error": "нет такой группы или ссылки"}, HTTPStatus.NOT_FOUND)
        svg = qr_svg(text, level)
        if svg is None:
            return self.send_json({"error": "qrencode не установлен или текст слишком длинный"},
                                  HTTPStatus.UNPROCESSABLE_ENTITY)
        # В QR пароль Hysteria2, поэтому без кэширования
        self.send_body(svg, "image/svg+xml", "no-store")

    def static(self, name, ctype):
        try:
            body = (STATIC_DIR / name).read_bytes()
        except OSError:
            return self.send_json({"error": "не найдено"}, HTTPStatus.NOT_FOUND)
        self.send_body(body, ctype, "no-store" if ctype.startswith("text/html") else "no-cache")

    def redirect(self, location):
        self.send_body(b"", "text/plain; charset=utf-8", "no-store", HTTPStatus.SEE_OTHER,
                       extra={"Location": location})

    def send_json(self, obj, status=HTTPStatus.OK, extra=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_body(body, "application/json; charset=utf-8", "no-store", status, extra=extra)

    def send_body(self, body, ctype, cache, status=HTTPStatus.OK, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in {**SECURITY_HEADERS, **(extra or {})}.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.address_string(), TICKET_IN_URL.sub(r"\1***", fmt % args)))


def main():
    ap = argparse.ArgumentParser(description="Веб-панель iof")
    ap.add_argument("--listen", default=os.environ.get("IOF_WEB_LISTEN", "127.0.0.1:8088"),
                    help="адрес:порт, по умолчанию 127.0.0.1:8088")
    ap.add_argument("--iof", default=os.environ.get("IOF_BIN", "/usr/local/bin/iof"))
    ap.add_argument("--base", default=os.environ.get("IOF_BASE", "/root/iof"))
    ap.add_argument("--auth-base", type=Path, help="каталог web-auth.json (по умолчанию тот же, что --base)")
    ap.add_argument("--ttl", type=int, default=int(os.environ.get("IOF_WEB_TTL", "20")),
                    help="сколько секунд держать результат опроса узлов")
    args = ap.parse_args()

    host, _, port = args.listen.rpartition(":")
    host = host.strip("[]") or "127.0.0.1"
    try:
        loopback = ipaddress.IPv4Address(host).is_loopback
    except ValueError:
        loopback = host == "localhost"
    if not loopback:
        sys.exit("Панель слушает только на loopback. Для внешнего входа настрой HTTPS-прокси.")

    auth = Credentials(args.auth_base or Path(args.base))
    try:
        auth.read()
    except OSError:
        sys.exit("Учётные данные панели недоступны. Проверь web-auth.json и запусти install.sh.")

    # Имена, по которым панель открывают в браузере. Через SSH-туннель это 127.0.0.1 или
    # localhost; за nginx с доменом добавь домен в IOF_WEB_HOSTS (через запятую)
    hosts = LOCAL_HOSTS | {h.strip().lower().strip("[]") for h in os.environ.get("IOF_WEB_HOSTS", "").split(",") if h.strip()}

    srv = PanelServer((host, int(port)), Handler)
    srv.daemon_threads = True
    srv.base = Path(args.base)
    srv.iof = args.iof
    srv.auth = auth
    srv.login_limits = {False: LoginLimit(), True: LoginLimit()}
    srv.hosts = hosts
    ssh_key = os.environ.get("IOF_SSH_KEY", "/root/.ssh/iof_ed25519")
    srv.ssh_pub = Path(ssh_key + ".pub")
    srv.hy2_template = Path(os.environ["HY2_TEMPLATE"]) if os.environ.get("HY2_TEMPLATE") else None
    srv.cache = StatusCache(args.iof, args.ttl)
    srv.public_status = iof_status.PublicStatus(srv.base)
    srv.controller_cache = StatusCache(args.iof, args.ttl, "controller")
    srv.countries = CountryCache()
    srv.probes = Probes(srv.base)

    # После каждой задачи: свежий статус узлов и отчёт с ПК, если он ждал своей очереди
    def on_done():
        srv.cache.invalidate()
        srv.controller_cache.invalidate()
        srv.probes.kick(srv.jobs, srv.iof)

    srv.jobs = Jobs(on_done=on_done)
    srv.terms = Terminals(os.environ.get("IOF_WEB_TERMINAL", "").strip() == "1", ssh_key)

    # Telegram-бот использует общую очередь задач независимо от выбранного сервера
    # Без бота страница «Телеграм бот» показывает причину из bot_error
    srv.bot, srv.bot_error = None, None
    if iof_bot_host is None:
        srv.bot_error = f"модуль iof_bot не загрузился: {BOT_IMPORT_ERROR}"
        log(f"бот: {srv.bot_error}, панель работает без бота")
    else:
        try:
            srv.bot = iof_bot_host.BotHost(srv.base, args.iof, ssh_key, jobs=srv.jobs, cache=srv.cache,
                                           views=BotViews(srv), actions=BotActions(srv),
                                           api=os.environ.get("IOF_TG_API"), log=log)
            srv.bot.start()
        except Exception as e:
            srv.bot, srv.bot_error = None, f"бот не запустился: {type(e).__name__}: {e}"
            log(f"бот: {srv.bot_error}, панель работает без бота")
    print(f"iof-web: http://{args.listen}/" + ("  (терминал включён)" if srv.terms.enabled else ""), file=sys.stderr)

    def shutdown(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, shutdown)
    status_stop = threading.Event()
    threading.Thread(target=iof_status.collect, args=(status_stop, srv.cache, srv.public_status, log),
                     daemon=True, name="public-status").start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        status_stop.set()
        if srv.bot:
            srv.bot.close()


if __name__ == "__main__":
    main()
