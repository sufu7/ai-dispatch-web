import { open } from "./crypto.js";
if (top !== self) { document.documentElement.replaceChildren(); throw new Error("不能嵌入"); }

const $ = (id) => document.getElementById(id);
const API = "https://api.github.com";
const MARK = "<!-- ai-dispatch -->";
const IDLE_MS = 30 * 60 * 1000;
let key = null, current = null, showClosed = false, seen = "", lastTouch = Date.now(), timer = null;

async function api(path, { method = "GET", body, accept = "application/vnd.github+json" } = {}) {
  const r = await fetch(`${API}/repos/${key.repo}/${path}`, {
    method, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { Authorization: `Bearer ${key.token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" },
    body: body && JSON.stringify(body),
  });
  if (r.status === 401) throw new Error("鑰匙已失效，請在家重新產生");
  if (!r.ok) throw new Error(`GitHub 回應 ${r.status}`);
  return accept.includes("raw") ? r.blob() : r.json();
}

function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").hidden = true), 5000);
}
async function busy(form, fn) {
  const buttons = [...form.querySelectorAll("button")];
  buttons.forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { toast(`沒有成功：${e.message}`); }
  buttons.forEach((b) => (b.disabled = false));
}

const state = (issue) => {
  const l = issue.labels.map((x) => x.name).find((n) => n.startsWith("狀態:"));
  if (issue.state === "closed") return "已結束";
  return l ? l.slice(3) : "等待 Mac 接單";
};
const when = (t) => new Date(t).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function loadList() {
  const all = await api(`issues?state=${showClosed ? "closed" : "open"}&sort=updated&per_page=50`);
  $("list").replaceChildren(...all.filter((i) => !i.pull_request).map((i) => {
    const b = document.createElement("button"), s = document.createElement("small");
    b.textContent = i.title;
    s.textContent = `${state(i)}・${when(i.updated_at)}`;
    b.append(s);
    b.classList.toggle("need", state(i) === "需要你");
    b.setAttribute("aria-current", String(i.number === current));
    b.onclick = () => show(i.number);
    return b;
  }));
  if (!$("list").children.length) $("list").textContent = showClosed ? "還沒有已結束的任務。" : "目前沒有進行中的任務。";
}

function message(item, mine) {
  const box = document.createElement("div"), head = document.createElement("small"), body = document.createElement("div");
  box.className = mine ? "msg mine" : "msg";
  head.textContent = `${mine ? "你" : "派工器"}・${when(item.created_at)}`;
  body.innerHTML = item.body_html;
  for (const a of body.querySelectorAll("a[href]")) {
    const m = a.href.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\/(results\/.+)$/);
    if (m) a.onclick = (e) => { e.preventDefault(); download(m[1]); };
    else { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  }
  box.append(head, body);
  return box;
}

async function download(path) {
  try {
    const blob = await api(`contents/${path}`, { accept: "application/vnd.github.raw+json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = decodeURIComponent(path.split("/").pop());
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) { toast(`下載沒有成功：${e.message}`); }
}

async function show(number) {
  if (number !== current) { current = number; seen = ""; $("thread").replaceChildren(); $("tname").textContent = "讀取中…"; $("rbody").value = ""; }
  $("compose").hidden = true;
  $("task").hidden = false;
  try { await loadTask(); await loadList(); } catch (e) { toast(e.message); }
}

async function loadTask() {
  const n = current, accept = "application/vnd.github.full+json";
  const issue = await api(`issues/${n}`, { accept });
  const comments = [];
  for (let page = 1; ; page++) {
    const batch = await api(`issues/${n}/comments?per_page=100&page=${page}`, { accept });
    comments.push(...batch);
    if (batch.length < 100) break;
  }
  if (n !== current) return;
  $("tname").textContent = issue.title;
  $("tstate").textContent = state(issue);
  const running = issue.state === "open" && ["處理中", "等待 Mac 接單"].includes(state(issue));
  $("cancel").hidden = !running;
  $("close").textContent = issue.state === "open" ? "結束這件" : "重新開啟";
  $("reply").hidden = issue.state !== "open";
  const stamp = JSON.stringify([issue.updated_at, comments.map((c) => [c.id, c.updated_at])]);
  if (stamp === seen) return;
  seen = stamp;
  $("thread").replaceChildren(message(issue, true), ...comments.map((c) => message(c, !(c.body || "").includes(MARK))));
}

function compose() {
  current = null;
  $("task").hidden = true;
  $("compose").hidden = false;
  $("title").focus();
  loadList().catch((e) => toast(e.message));
}

function lock() {
  key = null; current = null; seen = ""; showClosed = false;
  clearInterval(timer);
  $("app").replaceChildren();
  $("app").hidden = true; $("lock").hidden = false; $("pass").value = ""; $("pass").focus();
}
async function openApp() {
  const page = await fetch("app.html", { cache: "no-store", credentials: "omit" });
  if (!page.ok) throw new Error("介面載入失敗，請重新整理");
  $("app").innerHTML = await page.text();
  wire();
  await loadList();
}

function wire() {
  $("compose").onsubmit = (e) => {
    e.preventDefault();
    busy(e.target, async () => {
      const body = `### 需求內容\n\n${$("body").value.trim()}\n\n### 指定誰來做\n\n${$("worker").value}\n\n### 重要程度\n\n${$("importance").value}`;
      const issue = await api("issues", { method: "POST", body: { title: $("title").value.trim(), body } });
      e.target.reset();
      await show(issue.number);
    });
  };
  $("reply").onsubmit = (e) => {
    e.preventDefault();
    busy(e.target, async () => {
      await api(`issues/${current}/comments`, { method: "POST", body: { body: $("rbody").value.trim() } });
      e.target.reset();
      await loadTask();
    });
  };
  $("cancel").onclick = () => busy($("task"), async () => {
    await api(`issues/${current}/comments`, { method: "POST", body: { body: "取消" } });
    await loadTask();
  });
  $("close").onclick = () => busy($("task"), async () => {
    const closing = $("close").textContent === "結束這件";
    await api(`issues/${current}`, { method: "PATCH", body: { state: closing ? "closed" : "open" } });
    closing ? compose() : await show(current);
  });
  $("new").onclick = compose;
  $("lockbtn").onclick = lock;
  $("toggle").onclick = () => {
    showClosed = !showClosed;
    $("toggle").textContent = showClosed ? "看進行中的任務" : "看已結束的任務";
    loadList().catch((e) => toast(e.message));
  };
}

async function tick() {
  if (!key) return;
  if (Date.now() - lastTouch > IDLE_MS) return lock();
  if (document.hidden) return;
  try { if (current) await loadTask(); await loadList(); } catch { }
}

$("unlock").onsubmit = (e) => {
  e.preventDefault();
  busy(e.target, async () => {
    $("lockmsg").textContent = "開啟中…";
    try {
      const sealed = await fetch("key.json", { cache: "no-store", credentials: "omit" });
      if (!sealed.ok) throw new Error("這個網頁還沒設定鑰匙");
      const box = await sealed.json();
      try { key = await open($("pass").value, box); } catch { throw new Error("密語不對"); }
      await openApp();
      $("pass").value = ""; $("lockmsg").textContent = "";
      $("lock").hidden = true; $("app").hidden = false;
      lastTouch = Date.now();
      timer = setInterval(tick, 10000);
      compose();
    } catch (err) { lock(); $("lockmsg").textContent = err.message; }
  });
};
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => (lastTouch = Date.now()));
addEventListener("pagehide", lock);

fetch(`${API}/zen`, { cache: "no-store", credentials: "omit" }).then(
  (r) => ($("net").textContent = r.ok || r.status === 403 || r.status === 429 ? "連線正常，可以使用。" : `GitHub 回應 ${r.status}`),
  () => ($("net").textContent = "這個網路連不到 api.github.com，無法下單。"));
