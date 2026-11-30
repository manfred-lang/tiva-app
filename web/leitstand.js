"use strict";

// TIVA Leitstand – liest denselben Speicher wie die App (tiva-prototype-v1).
// Ist dort noch nichts, zeigt er Beispielwerte aus den vier Archivprojekten.
const storageKey = "tiva-prototype-v1";
const $ = selector => document.querySelector(selector);
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => entities[c]);
const workflowStatus = item => item.workflowStatus ?? item.status;
const isOpenProject = p => p.status !== "Abgeschlossen" && p.status !== "Archiviert";
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const count = (n, one, many) => n + " " + (n === 1 ? one : many);

function demoData() {
  const projects = [
    { id: "p-lbs", code: "LBS-ST-PETER-2026-T2", name: "LBS St. Peter – Teil 2", place: "8010 Graz", customer: "Hereschwerke GmbH", status: "Aktiv",
      metadata: { Gewerk: "Baulicher Brandschutz", "System laut Einbaubestätigung": "HENSOMASTIK Kombischott EI90/EI120", "Klassifizierung laut Einbaubestätigung": "EI 90", ETA: "ETA-20/1309 vom 27.08.2024", "Monteur laut Aufmaß": "Sommer", Aufmaßdatum: "25.11.2026" } },
    { id: "p-steyr", code: "STEYRERGASSE-116-2026", name: "Steyrergasse 116", place: "Graz", customer: "Holding Graz", status: "Aktiv" },
    { id: "p-bvaeb", code: "BVAEB-GRAZ-2026", name: "BVAEB Geschäftsstelle Graz", place: "Graz", customer: "BVAEB", status: "Aktiv" },
    { id: "p-lurn", code: "DK-261015-LURNFELD", name: "SeneCura Lurnfeld", place: "9813 Lurnfeld", customer: "M&R Bau GmbH", status: "Aktiv" }
  ];
  const entries = [];
  const add = (projectId, n, status, prefix = "AS") => { for (let i = 0; i < n; i++) entries.push({ projectId, status, position: prefix + " " + String(entries.length + 1).padStart(3, "0"), photoKey: "x" }); };
  add("p-lbs", 18, "pending"); add("p-lbs", 37, "checked");
  add("p-steyr", 12, "pending"); add("p-steyr", 41, "checked");
  add("p-bvaeb", 11, "checked");
  add("p-lurn", 3, "pending"); add("p-lurn", 4, "checked");
  const documents = [
    { projectId: "p-lbs", type: "Dokumentation", status: "draft", revision: 2 },
    { projectId: "p-steyr", type: "Dokumentation", status: "released", revision: 1 },
    { projectId: "p-bvaeb", type: "Dokumentation", status: "sent", revision: 1 },
    { projectId: "p-lurn", type: "Angebot", status: "draft", revision: 1 },
    { projectId: "p-lurn", type: "Rechnung", status: "draft", revision: 1 },
    { projectId: "p-bvaeb", type: "Lieferschein", status: "released", revision: 1 }
  ];
  return { projects, entries, documents, demo: true };
}

function readData() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.projects?.length) return { projects: saved.projects, entries: saved.entries ?? [], documents: saved.documents ?? [], demo: false };
  } catch { /* fällt auf Beispielwerte zurück */ }
  return demoData();
}

const data = readData();

function storageKb() {
  try { return Math.round((localStorage.getItem(storageKey)?.length ?? 0) * 2 / 1024); } catch { return 0; }
}

function render() {
  const { projects, entries, documents } = data;
  const live = entries.filter(e => workflowStatus(e) !== "archived");
  const pending = live.filter(e => workflowStatus(e) === "pending").length;
  const checked = live.filter(e => workflowStatus(e) === "checked").length;
  const drafts = documents.filter(d => workflowStatus(d) === "draft");
  const released = documents.filter(d => workflowStatus(d) === "released");
  const sent = documents.filter(d => workflowStatus(d) === "sent");
  const photos = entries.reduce((sum, e) => sum + (e.photoKey ? 1 : (Array.isArray(e.photos) ? e.photos.length : 0)), 0);
  const openProjects = projects.filter(isOpenProject);
  const progress = pct(checked, pending + checked);
  const desktop = location.protocol === "http:" && location.hostname === "127.0.0.1";

  // Kopf + Status
  const needs = pending + drafts.length + released.length;
  $("#sys-status").classList.toggle("warn", pending > 0);
  $("#sys-status-text").textContent = pending > 0 ? "Prüfung offen" : "Alles erledigt";

  // Übersicht
  const kb = storageKb();
  const meters = [
    ["Aufmaße geprüft", progress, progress + " %", progress >= 75],
    ["Positionen", 100, String(live.length)],
    ["Fotos", Math.min(100, pct(photos, live.length || 1)), String(photos)],
    ["Dokumente frei", pct(released.length + sent.length, documents.length), (released.length + sent.length) + " / " + documents.length],
    ["Gerätespeicher", Math.min(100, pct(kb, 5120)), kb ? kb + " KB" : "–"],
    ["Projekte offen", pct(openProjects.length, projects.length), openProjects.length + " / " + projects.length]
  ];
  $("#meters").innerHTML = meters.map(([label, w, value, good]) =>
    `<div class="meter ${good ? "good" : ""}"><dt>${label}</dt><span class="bar"><i style="--w:${w}%"></i></span><dd>${value}</dd></div>`).join("");
  $("#ring").style.setProperty("--p", progress);
  $("#ring-value").textContent = progress + " %";
  $("#ring-label").textContent = progress >= 90 ? "Sehr gut" : progress >= 60 ? "Gut" : "Offen";

  // Geräte
  const devices = [
    ["🖥︎", "PC · TIVA Desktop", desktop ? "Verbunden" : "Browser", desktop ? "on" : "wait"],
    ["⇄", "WLAN-Dienst :4178", desktop ? "Aktiv" : "Nicht geprüft", desktop ? "on" : "wait"],
    ["📱︎", "Android-App", "Code nötig", "off"],
    ["", "iPhone (Home-Bildschirm)", "Code nötig", "off"],
    ["🔑︎", "Archivschlüssel", "Angelegt", "on"],
    ["▤", "Projektarchiv", count(projects.length, "Projekt", "Projekte"), "on"]
  ];
  $("#devices").innerHTML = devices.map(([icon, name, state, cls]) =>
    `<li class="row"><span>${icon}</span><b>${name}</b><em class="${cls}">${state}</em></li>`).join("");
  $("#devices-count").textContent = devices.filter(d => d[3] === "on").length + " aktiv";
  $("#wlan").textContent = desktop ? "Port 4178 · aktiv" : "Port 4178";

  // Termine (aus den Projektdaten, sonst Einrichtung)
  const dated = projects.filter(p => p.metadata?.Aufmaßdatum).slice(0, 2);
  $("#plan").innerHTML = (dated.length
    ? dated.map(p => link("▦", "Aufmaß " + p.name, p.metadata.Aufmaßdatum + " · " + (p.metadata["Monteur laut Aufmaß"] ?? p.place)))
    : [link("▦", "Aufmaßtermin anlegen", "Termine erscheinen hier automatisch")]
  ).concat(link("⏰", "Erinnerung setzen", "TIVA erinnert dich rechtzeitig")).join("");

  // Hinweise
  const alerts = [];
  if (pending) alerts.push(["warn", "△", count(pending, "Aufmaß wartet", "Aufmaße warten") + " auf Prüfung", "Fotos und Maße vom Handy sind im Büro angekommen.", "PRÜFEN"]);
  if (drafts.length) alerts.push(["crit", "!", count(drafts.length, "Entwurf", "Entwürfe") + " nicht freigegeben", "Dokumentation erst nach Freigabe versenden.", "OFFEN"]);
  alerts.push(["live", "✓", "Archiv gesichert", data.demo ? "Beispieldaten – noch kein Projekt geladen." : "Lokaler Stand im Browser gespeichert.", "LIVE"]);
  $("#alerts").innerHTML = alerts.slice(0, 3).map(([cls, ic, title, text, tag]) =>
    `<li class="alert ${cls}"><span class="ic">${ic}</span><div><b>${safe(title)}</b><p>${safe(text)}</p></div><span class="tag">${tag}</span></li>`).join("");

  // Kern: Hauptprojekt = offenes Projekt mit den meisten offenen Prüfungen
  const byPending = id => live.filter(e => e.projectId === id && workflowStatus(e) === "pending").length;
  const main = [...openProjects].sort((a, b) => byPending(b.id) - byPending(a.id))[0] ?? projects[0];
  if (main) {
    const m = main.metadata ?? {};
    const mine = live.filter(e => e.projectId === main.id);
    const minePending = mine.filter(e => workflowStatus(e) === "pending").length;
    $("#project-code").textContent = main.code ?? "Projekt";
    $("#t-project").textContent = main.name;
    $("#project-place").textContent = [main.place, main.customer].filter(Boolean).join(" · ");
    const diag = [
      ["🔥︎", "Gewerk", m.Gewerk ?? "Baulicher Brandschutz"],
      ["⛨", "System", m["System laut Einbaubestätigung"] ?? "–"],
      ["◎", "Klassifizierung", (m["Klassifizierung laut Einbaubestätigung"] ?? "–") + (m.ETA ? " · " + m.ETA.split(" ")[0] : "")],
      ["▤", "Positionen", `${mine.length} · <i>${mine.length - minePending} geprüft</i>`],
      ["👷︎", "Monteur", m["Monteur laut Aufmaß"] ?? "–"],
      ["◷", "Aufmaß", m.Aufmaßdatum ?? "–"]
    ];
    $("#diag").innerHTML = diag.map(([i, dt, dd]) => `<div><span class="i">${i}</span><dt>${dt}</dt><dd>${dt === "Positionen" ? dd : safe(dd)}</dd></div>`).join("");
    const status = $("#core-status");
    status.textContent = minePending ? minePending + " Positionen offen" : "Vollständig geprüft";
    status.classList.toggle("warn", minePending > 0);
  }
  $("#spark").innerHTML = `<polyline points="${Array.from({ length: 40 }, (_, i) => `${i * 4.1},${12 + Math.sin(i * 0.9) * 5 + Math.sin(i * 2.3) * 3}`).join(" ")}"/>`;

  // Aufgaben
  const tasks = [
    ["⊞", "Aufmaß prüfen", count(pending, "Aufmaß wartet auf Prüfung", "Aufmaße warten auf Prüfung"), pending],
    ["▧", "Dokumente freigeben", count(drafts.length, "Entwurf wartet", "Entwürfe warten") + " auf Freigabe", drafts.length],
    ["↗", "Versand vorbereiten", count(released.length, "Dokument ist versandbereit", "Dokumente sind versandbereit"), released.length]
  ];
  const prio = tasks.findIndex(t => t[3] > 0);
  $("#tasks").innerHTML = tasks.map(([i, name, detail, n], index) =>
    `<li><a href="index.html" class="${index === prio ? "prio" : ""}"><span class="i">${i}</span><span><b>${name}</b><span>${detail}</span></span><span class="n num">${n}</span></a></li>`).join("");
  $("#tasks-count").textContent = count(needs, "offener Schritt", "offene Schritte");

  // Offene Projekte
  $("#ops-count").textContent = openProjects.length + " aktiv";
  $("#projects").innerHTML = openProjects.slice(0, 4).map(p => {
    const all = live.filter(e => e.projectId === p.id);
    const done = all.filter(e => workflowStatus(e) === "checked").length;
    const share = pct(done, all.length);
    return `<li><a href="index.html"><span><b>${safe(p.name)}</b><span>${safe(p.code ?? p.place ?? "")}</span></span><span class="pct num">${done}/${all.length}</span><span class="mini"><i style="--w:${share}%"></i></span></a></li>`;
  }).join("") || `<li class="muted small">Keine offenen Projekte.</li>`;

  // Braucht dich
  const name = id => projects.find(p => p.id === id)?.name ?? "Projekt";
  const needRows = [
    ...drafts.map(d => ["◎", `${d.type} · ${name(d.projectId)}`, "Freigeben"]),
    ...released.map(d => ["↗", `${d.type} · ${name(d.projectId)}`, "Senden"])
  ];
  $("#needs-count").textContent = needs;
  $("#needs").innerHTML = needRows.slice(0, 4).map(([i, label, act]) =>
    `<li class="row"><span>${i}</span><b>${safe(label)}</b><a class="act" href="index.html">${act}</a></li>`).join("") || `<li class="muted small">Nichts offen.</li>`;

  // Dokumente
  const docBadge = d => ({ draft: ["Entwurf", ""], released: ["Freigegeben", "good"], sent: ["Versendet", "good"], archived: ["Archiviert", ""] })[workflowStatus(d)] ?? ["–", ""];
  const docIcon = { Dokumentation: "▧", Angebot: "€", Lieferschein: "⇥", Rechnung: "₪" };
  $("#docs-count").textContent = documents.length;
  $("#docs").innerHTML = documents.slice(0, 5).map(d => {
    const [label, cls] = docBadge(d);
    return `<li><a href="index.html"><span class="i">${docIcon[d.type] ?? "▧"}</span><span><b>${safe(d.type)}</b><span>${safe(name(d.projectId))}${d.revision ? " · Rev. " + d.revision : ""}</span></span><span class="badge ${cls}">${label}</span></a></li>`;
  }).join("") || `<li class="muted small">Noch keine Dokumente.</li>`;

  // Aktivität
  const activity = [
    [`Aufmaß ${main?.name ?? ""} übermittelt`, "vor 2 Min."],
    [`${drafts[0]?.type ?? "Dokumentation"} als Entwurf erzeugt`, "vor 14 Min."],
    ["Handy-Abgleich über WLAN", "vor 1 Std."],
    ["Archivprojekt importiert", "heute"]
  ];
  $("#activity").innerHTML = activity.map(([t, time]) => `<li><b>${safe(t)}</b><time>${time}</time></li>`).join("");

  // Sprachbefehle
  $("#voice-list").innerHTML = ["„Zeig offene Aufmaße“", "„Erstelle die Dokumentation“", "„Verbinde das Handy“"].map(t => `<li>${t}</li>`).join("");
  $("#wave").innerHTML = Array.from({ length: 56 }, (_, i) => `<i style="--h:${Math.round(4 + Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.17)) * 28)}px;--d:${(i % 9) * -0.1}s"></i>`).join("");

  $("#data-source").textContent = data.demo ? "Beispieldaten" : "Live · Gerätespeicher";
}

function link(icon, title, sub) {
  return `<li><a href="index.html"><span class="i">${icon}</span><span><b>${safe(title)}</b><span>${safe(sub)}</span></span><span class="chev">›</span></a></li>`;
}

// Uhr
const dateFmt = new Intl.DateTimeFormat("de-AT", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("de-AT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
function tick() {
  const now = new Date();
  $("#datum").textContent = dateFmt.format(now);
  $("#uhrzeit").textContent = timeFmt.format(now);
}

// Hinweis
let noticeTimer;
function announce(message) {
  clearTimeout(noticeTimer);
  $("#notice").textContent = message;
  noticeTimer = setTimeout(() => { $("#notice").textContent = ""; }, 4500);
}
function speak(text) {
  if (!$("#auto").checked || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "de-AT";
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

// Assistent: Hören → Denken → Planen → Ausführen
const stateLabels = { bereit: "Bereit", hoeren: "Hört zu", denken: "Denkt", planen: "Plant", ausfuehren: "Führt aus" };
function setState(state) {
  document.body.dataset.state = state;
  $("#assist-state").textContent = stateLabels[state];
  document.querySelectorAll("#phases li").forEach(li => li.classList.toggle("on", li.dataset.phase === state));
  const talk = $("#talk");
  talk.setAttribute("aria-pressed", String(state === "hoeren"));
  $("#talk-sub").textContent = state === "hoeren" ? "Ich höre zu …" : "Zum Sprechen tippen";
}

const commands = [
  [/aufma(ß|ss).*(prüf|offen)|offene aufma/i, "Ich öffne die Prüfung.", "index.html"],
  [/dokument|bericht/i, "Ich öffne die Ausgabe.", "index.html"],
  [/handy|verbind/i, "Am PC in TIVA auf „Handy verbinden“ tippen, dann den 8-stelligen Code am Handy eingeben.", null],
  [/projekt/i, "Ich öffne die Projekte.", "index.html"]
];
function handle(text) {
  setState("denken");
  setTimeout(() => {
    setState("planen");
    const hit = commands.find(([re]) => re.test(text));
    setTimeout(() => {
      setState("ausfuehren");
      const reply = hit ? hit[1] : `Das habe ich noch nicht gelernt: „${text}“.`;
      announce(reply); speak(reply);
      setTimeout(() => { setState("bereit"); if (hit?.[2]) location.href = hit[2]; }, 1400);
    }, 600);
  }, 600);
}

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognizer = null;
function listen() {
  if (document.body.dataset.state === "hoeren") { recognizer?.stop(); setState("bereit"); return; }
  setState("hoeren");
  if (!Recognition) {
    announce("Spracherkennung gibt es in diesem Browser nicht. Beispiel: „Zeig offene Aufmaße“.");
    setTimeout(() => handle("Zeig offene Aufmaße"), 1600);
    return;
  }
  recognizer = new Recognition();
  recognizer.lang = "de-AT";
  recognizer.interimResults = false;
  recognizer.onresult = event => handle(event.results[0][0].transcript);
  recognizer.onerror = () => { setState("bereit"); announce("Ich habe nichts verstanden. Bitte noch einmal."); };
  recognizer.onend = () => { if (document.body.dataset.state === "hoeren") setState("bereit"); };
  recognizer.start();
}

document.addEventListener("click", event => {
  const target = event.target.closest("[data-cmd], #talk");
  if (!target) return;
  const cmd = target.id === "talk" ? "sprechen" : target.dataset.cmd;
  if (cmd === "sprechen") listen();
  if (cmd === "stopp") { recognizer?.abort(); speechSynthesis?.cancel?.(); setState("bereit"); announce("Assistent gestoppt."); }
  if (cmd === "handy") announce(commands[2][1]);
});

render();
tick();
setInterval(tick, 1000);
setState("bereit");
window.addEventListener("storage", event => { if (event.key === storageKey) location.reload(); });
