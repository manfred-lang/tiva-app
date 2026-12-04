"use strict";

const storageKey = "tiva-prototype-v1";
const types = ["Dokumentation", "Angebot", "Lieferschein", "Rechnung"];
const states = ["Aktiv", "In Vorbereitung", "Abgeschlossen", "Archiviert"];
const exampleProjects = new Set(["demo-1", "demo-2", "demo-3"]);
const reopenedProjectCodes = new Set(["BVAEB-GRAZ-2026", "STEYRERGASSE-116-2026", "DK-261015-LURNFELD"]);
let data = readProjects();

function readProjects() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return { projects: [], entries: [], documents: [] };
  }
  if (!saved) return { projects: [], entries: [], documents: [] };
  const projects = saved.projects.filter(project => !exampleProjects.has(project.id)).map(project => {
    if (project.status !== "Archiviert" || project.reopenedForWorkflow || !reopenedProjectCodes.has(project.code)) return project;
    return { ...project, status: "Aktiv", reopenedForWorkflow: true };
  });
  const populate = new Set(projects.filter(project =>
    project.status === "Aktiv" && reopenedProjectCodes.has(project.code) && !project.archiveWorkflowPrepared &&
    saved.documents.some(doc => doc.projectId === project.id && doc.status === "archived")
  ).map(project => project.id));
  if (!populate.size && projects.length === saved.projects.length && projects.every((project, index) => project === saved.projects[index])) return saved;
  const updated = {
    projects: projects.map(project => populate.has(project.id) ? { ...project, archiveWorkflowPrepared: true } : project),
    entries: saved.entries.filter(entry => !exampleProjects.has(entry.projectId)).map(entry =>
      populate.has(entry.projectId) && entry.status === "archived" ? { ...entry, workflowStatus: "pending" } : entry),
    documents: saved.documents.filter(doc => !exampleProjects.has(doc.projectId)).map(doc =>
      populate.has(doc.projectId) && doc.status === "archived" ? { ...doc, workflowStatus: "draft" } : doc)
  };
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
  } catch {
    // The project list can still be opened if persistence is unavailable.
  }
  return updated;
}
let role = "office";
let page = "home";
let queueFilter = "all";
let activeProject = null;
let activeTab = "overview";
let noticeTimer;
const photoUrls = new Set();
const main = document.querySelector("#main");
const dialog = document.querySelector("#dialog");
const rolePicker = document.querySelector("#role");
const notice = document.querySelector("#notice");

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const safe = value => String(value ?? "").replace(/[&<>"']/g, character => entities[character]);
const newId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
const count = (number, singular, plural) => number + " " + (number === 1 ? singular : plural);
const dimensions = entry => (entry.originalMeasure ? safe(entry.originalMeasure) : entry.width + " × " + entry.height + " mm") + " · " + entry.quantity + " Stk.";
const money = new Intl.NumberFormat("de-AT", { style: "currency", currency: "EUR" });
const demoRate = 120;
const projectEntries = id => data.entries.filter(entry => entry.projectId === id);
const projectDocuments = id => data.documents.filter(document => document.projectId === id);
const isExecutionPosition = entry => /^AS \d{3}$/.test(entry.position ?? "") && Boolean(entry.photoKey);
const isOpenProject = project => project.status !== "Abgeschlossen" && project.status !== "Archiviert";
const workflowStatus = item => item.workflowStatus ?? item.status;
const isReleasedDocumentation = doc => doc.type === "Dokumentation" && ["released", "sent"].includes(workflowStatus(doc));
const jpegData = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const photoCount = entry => entry.photoKey ? 1 : entry.photos.length;
// App-Modus: TIVA läuft als installierte Android-App (Capacitor) und holt das Archiv vom PC im WLAN.
const nativeApp = Boolean(globalThis.Capacitor?.isNativePlatform?.());
const pcAddressKey = "tiva-pc-address";
const pcTokenKey = "tiva-pc-token";
let wlanBase = "";
const wlanPage = nativeApp || (location.protocol === "http:" && location.hostname !== "127.0.0.1" && location.hostname !== "localhost");
function pcBaseUrl(value) {
  const input = String(value ?? "").trim().replace(/\/+$/, "");
  const match = input.match(/^(?:http:\/\/)?((?:10|172|192)\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3})(?::4178)?$/);
  return match ? `http://${match[1]}:4178` : null;
}
const desktopPage = location.protocol === "http:" && location.hostname === "127.0.0.1";
const desktopArchiveMissing = () => desktopPage && [...reopenedProjectCodes].some(code =>
  !data.projects.some(project => project.code.toUpperCase() === code));

function save(next, message) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    announce("Der Browser konnte die Änderung nicht speichern. Versuch es mit weniger Fotos.");
    return false;
  }
  data = next;
  if (dialog.open) dialog.close();
  render();
  announce(message);
  publishStand();
  publishProjects();
  return true;
}

// PC → Handy: Bearbeitungsstand der Archivprojekte (Prüfung, Korrekturen, Freigabe, Versand).
// Zugeordnet wird über Projektkürzel und Positionsnummer, weil das Handy eigene IDs vergibt.
const entryStates = new Set(["pending", "checked"]);
const documentStates = new Set(["draft", "released", "sent"]);
function standSnapshot(source) {
  return {
    format: "tiva-stand-v1",
    projects: source.projects.flatMap(project => {
      const doc = source.documents.find(item => item.projectId === project.id && item.status === "archived");
      if (!doc) return [];
      const entries = Object.fromEntries(source.entries
        .filter(entry => entry.projectId === project.id && entry.status === "archived" && entry.position)
        .map(entry => [entry.position, {
          workflowStatus: entry.workflowStatus ?? null,
          systemType: entry.systemType,
          originalSystemType: entry.originalSystemType ?? null
        }]));
      return [{
        code: project.code, status: project.status, name: project.name, place: project.place, customer: project.customer ?? "",
        document: { workflowStatus: doc.workflowStatus ?? null, recipient: doc.recipient ?? null },
        entries
      }];
    })
  };
}

let standPush = Promise.resolve();
function publishStand() {
  if (!desktopPage) return;
  const body = JSON.stringify(standSnapshot(data));
  standPush = standPush
    .then(() => fetch("/wlan-stand", { method: "POST", headers: { "Content-Type": "application/json" }, body, cache: "no-store", redirect: "error" }))
    .catch(() => {});
}

async function fetchStand(token) {
  try {
    const response = await fetch(wlanBase + "/wlan-stand.json", {
      headers: { Authorization: (/^[0-9]{8}$/.test(token) ? "Pairing " : "Bearer ") + token },
      cache: "no-store",
      redirect: "error",
      ...(AbortSignal.timeout ? { signal: AbortSignal.timeout(15000) } : {})
    });
    return response.status === 200 ? await response.json() : null;
  } catch {
    return null;
  }
}

// Übernimmt den PC-Stand in `next`. Ergebnis: true, wenn sich etwas geändert hat.
function applyStand(next, stand) {
  if (stand?.format !== "tiva-stand-v1" || !Array.isArray(stand.projects)) return false;
  let changed = false;
  const text = value => typeof value === "string" && value.length <= 250;
  const assign = (target, key, value) => {
    if (value === null) {
      if (key in target) {
        delete target[key];
        changed = true;
      }
    } else if (target[key] !== value) {
      target[key] = value;
      changed = true;
    }
  };
  for (const incoming of stand.projects) {
    if (!text(incoming?.code)) continue;
    const project = next.projects.find(item => item.code.toLowerCase() === incoming.code.toLowerCase());
    if (!project) continue;
    if (states.includes(incoming.status)) assign(project, "status", incoming.status);
    for (const key of ["name", "place", "customer"]) if (text(incoming[key]) && (incoming[key] || key === "customer")) assign(project, key, incoming[key]);
    for (const entry of next.entries) {
      if (entry.projectId !== project.id || entry.status !== "archived") continue;
      const state = incoming.entries?.[entry.position];
      if (!state) continue;
      if (state.workflowStatus === null || entryStates.has(state.workflowStatus)) assign(entry, "workflowStatus", state.workflowStatus);
      if (text(state.systemType) && state.systemType.trim()) assign(entry, "systemType", state.systemType);
      if (state.originalSystemType === null || text(state.originalSystemType)) assign(entry, "originalSystemType", state.originalSystemType);
    }
    const doc = next.documents.find(item => item.projectId === project.id && item.status === "archived");
    const docState = incoming.document;
    if (!doc || !docState) continue;
    if (docState.workflowStatus === null || documentStates.has(docState.workflowStatus)) assign(doc, "workflowStatus", docState.workflowStatus);
    if (docState.recipient === null || text(docState.recipient)) assign(doc, "recipient", docState.recipient);
    const released = ["released", "sent"].includes(doc.workflowStatus);
    if (released && !doc.projectSnapshot) {
      doc.projectSnapshot = structuredClone(project);
      changed = true;
    } else if (!released && doc.projectSnapshot) {
      delete doc.projectSnapshot;
      changed = true;
    }
  }
  return changed;
}

function announce(message) {
  window.clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = window.setTimeout(() => { notice.textContent = ""; }, 4500);
}

function button(label, action, style = "secondary", id = "") {
  return `<button type="button" class="button ${style}" data-action="${action}" data-id="${safe(id)}">${safe(label)}</button>`;
}

function badge(label, style = "") {
  return `<span class="badge ${style}">${safe(label)}</span>`;
}

function entryBadge(entry) {
  const status = workflowStatus(entry);
  if (status === "archived") return badge("Archiviert");
  return status === "checked" ? badge("Geprüft", "good") : badge("Zur Prüfung", "pending");
}

function documentBadge(doc) {
  const status = workflowStatus(doc);
  if (status === "archived") return badge("Archiviert");
  if (role === "field") return badge("Freigegeben", "good");
  if (status === "sent") return badge("Versand simuliert", "good");
  if (status === "released") return badge("Freigegeben", "good");
  return badge("Entwurf");
}

function render() {
  document.body.dataset.role = role;
  const nav = [
    ["home", "◈", "Start"],
    ["projects", "▤", "Projekte"],
    ["inputs", "⊞", role === "office" ? "Prüfung" : "Eingaben"],
    ["outputs", "▧", role === "office" ? "Ausgabe" : "Dokumentation"]
  ];
  document.querySelector("#navigation").innerHTML = nav.map(([key, icon, label]) =>
    `<button class="nav-button" data-action="page" data-id="${key}" ${page === key ? 'aria-current="page"' : ""}><span class="nav-icon" aria-hidden="true">${icon}</span>${label}</button>`).join("");
  const project = data.projects.find(item => item.id === activeProject);
  const title = nav.find(([key]) => key === page)?.[2] ?? "Projekte";
  document.querySelector("#breadcrumb").innerHTML = "TIVA / <strong>" + safe(project?.name ?? title) + "</strong>";
  if (project) main.innerHTML = projectView(project);
  else if (page === "projects") main.innerHTML = projectsView();
  else if (page === "inputs") main.innerHTML = inputsView();
  else if (page === "outputs") main.innerHTML = outputsView();
  else main.innerHTML = dashboard();
}

function dashboard() {
  const pending = data.entries.filter(entry => workflowStatus(entry) === "pending").length;
  const checked = data.entries.filter(entry => workflowStatus(entry) === "checked").length;
  const currentEntries = pending + checked;
  const drafts = data.documents.filter(doc => workflowStatus(doc) === "draft").length;
  const ready = data.documents.filter(doc => workflowStatus(doc) === "released").length;
  const awaitingRelease = data.documents.filter(doc => doc.status === "archived" && workflowStatus(doc) === "draft").length;
  const office = role === "office";
  const openProjects = data.projects.filter(isOpenProject);
  const open = pending + drafts + ready;
  const goals = office ? [
    ["Aufmaß prüfen", count(pending, "Aufmaß wartet auf Prüfung", "Aufmaße warten auf Prüfung"), "inputs", "pending", pending, "⊞"],
    ["Dokumente freigeben", count(drafts, "Entwurf wartet auf Freigabe", "Entwürfe warten auf Freigabe"), "outputs", "draft", drafts, "▧"],
    ["Versand vorbereiten", count(ready, "Dokument ist versandbereit", "Dokumente sind versandbereit") +
      (awaitingRelease ? ` · ${awaitingRelease} warten auf Freigabe` : ""), "outputs", "shipping", ready + awaitingRelease, "↗"]
  ] : [
    ["Aufmaß erfassen", "Maße und Fotos vor Ort aufnehmen", "", "", null, "+"],
    ["Prüfstatus ansehen", count(pending, "Aufmaß beim Büro", "Aufmaße beim Büro"), "inputs", "all", null, "⊞"],
    ["Dokumentation lesen", count(visibleDocuments().length, "freigegebene Dokumentation", "freigegebene Dokumentationen"), "outputs", "all", null, "▧"]
  ];
  const priority = office ? goals.findIndex(goal => goal[4] > 0) : 0;
  const orderedGoals = priority > 0 ? [goals[priority], ...goals.filter((_, index) => index !== priority)] : goals;
  return `<div class="start">
    ${desktopArchiveMissing()
      ? `<section class="panel"><h2>Projektarchiv</h2>${button("Fehlende Projekte laden", "desktop-archive", "primary")}</section>`
      : ""}
    ${wlanPage && !data.documents.some(doc => doc.status === "archived")
      ? `<section class="panel"><h2>Projektarchiv im WLAN</h2>${button("Archiv mit Zugangscode öffnen", "wlan-archive", "primary")}</section>`
      : ""}
    <section class="vision" aria-labelledby="vision-title">
      <div class="vision-content">
        <p class="vision-label">30 Jahre <span aria-hidden="true"></span> TIVA 2027</p>
        <h1 id="vision-title">Von der KI-Vision <em>zur Realität.</em></h1>
        <p class="vision-flow">Vom Aufmaß zum fertigen Dokument.</p>
      </div>
    </section>
    <section class="work-queue" aria-labelledby="queue-title">
      <div class="queue-head">
        <h2 id="queue-title">${office ? "Was steht an?" : "Auf der Baustelle"}</h2>
        ${office ? `<p class="queue-count">${open ? count(open, "offener Schritt", "offene Schritte") : "Keine Aufgaben in der Warteschlange"}</p>` : ""}
      </div>
      <div class="goals">
        ${orderedGoals.map(([label, detail, destination, filter, total, icon], index) => `
          <button type="button" class="goal ${index === 0 && priority !== -1 ? "goal-priority" : ""}" data-action="${destination ? "page" : "entry-form"}" data-id="${destination}" data-filter="${filter}">
            <span class="goal-top"><span class="goal-icon" aria-hidden="true">${icon}</span>${total === null ? "" : `<strong class="goal-number" aria-hidden="true">${total}</strong>`}</span>
            <span class="goal-name">${label}</span>
            <span class="goal-detail">${detail}</span>
          </button>`).join("")}
      </div>
    </section>
    ${openProjects.length ? `<section class="work-queue" aria-labelledby="open-projects-title">
      <div class="queue-head"><h2 id="open-projects-title">Offene Projekte</h2></div>
      <div class="cards">${openProjects.map(projectCard).join("")}</div>
    </section>` : ""}
    <section class="project-progress" aria-labelledby="workflow-title">
      <div><h2 id="workflow-title">Aufmaß im Überblick</h2>
        <p>${currentEntries ? `${checked} von ${currentEntries} Aufmaßen geprüft` : "Noch keine neuen Aufmaße zur Bearbeitung."}</p>
      </div>
      ${currentEntries ? `<progress aria-labelledby="workflow-title" value="${checked}" max="${currentEntries}"></progress>` : ""}
      ${button("Projekte öffnen", "page", "secondary", "projects")}
      ${location.hostname === "127.0.0.1" ? button("Handy verbinden", "wlan-pair") : ""}
    </section>
  </div>`;
}

function projectsView() {
  return `<section>
    <div class="intro"><div><h1>Projekte</h1><p>${count(data.projects.filter(project => project.status === "Aktiv").length, "aktives Projekt", "aktive Projekte")}</p></div>
    ${role === "office" ? `<div class="item-actions">${wlanPage ? button("Archiv mit Zugangscode öffnen", "wlan-archive") : ""}${desktopArchiveMissing() ? button("Fehlende Projekte laden", "desktop-archive") : ""}${button("Archivprojekt importieren", "archive-import")}${button("+ Projekt anlegen", "project-form", "primary")}</div>` : ""}</div>
    <div class="section-head"><input type="search" class="search" id="search" aria-label="Projekte suchen" placeholder="Projekt suchen"></div>
    <div class="cards" id="project-cards">${data.projects.map(projectCard).join("")}</div>
    ${data.projects.length ? "" : '<p class="empty">In diesem Browser sind noch keine Projekte gespeichert.</p>'}
    <p id="no-results" class="empty" hidden>Kein Projekt gefunden.</p>
  </section>`;
}

function projectCard(project) {
  const entries = projectEntries(project.id);
  const pending = entries.filter(entry => workflowStatus(entry) === "pending").length;
  const search = [project.name, project.code, project.place, project.customer].join(" ").toLowerCase();
  return `<button class="card project-card" data-action="project" data-id="${safe(project.id)}" data-search="${safe(search)}">
    <div><div class="project-code">${safe(project.code)}</div><h3>${safe(project.name)}</h3><p>${safe(project.place)}</p></div>
    ${badge(project.status, project.status === "Aktiv" ? "good" : "")}
    <p class="project-meta">${count(entries.length, "Aufmaß", "Aufmaße")}${pending ? " · " + pending + " zur Prüfung" : ""}</p>
  </button>`;
}

function projectView(project) {
  const tabs = [["overview", "Übersicht"], ["entries", "Aufmaß + Fotos"], ["documents", role === "office" ? "Ausgabe" : "Dokumentation"]];
  const placeAndCustomer = [project.place, project.customer].filter(Boolean).map(safe).join(" · ");
  const docs = visibleDocuments(project.id);
  const entries = projectEntries(project.id);
  let content = `<div class="cards">
    <section class="panel"><h3>Aufmaß + Fotos</h3><p class="muted">${count(entries.length, "Erfassung", "Erfassungen")} im Projekt</p>${button("Eingaben öffnen", "tab", "secondary", "entries")}</section>
    <section class="panel"><h3>${role === "office" ? "Ausgabe" : "Dokumentation"}</h3><p class="muted">${count(docs.length, "Dokument", "Dokumente")}</p>${button("Dokumente öffnen", "tab", "secondary", "documents")}</section>
  </div>`;
  if (project.metadata && role === "office") {
    content += `<section class="panel archive-panel"><h3>Angaben aus der Ausführungsdokumentation</h3>
      ${archiveDetails(project.metadata)}</section>`;
  }
  if (activeTab === "entries") {
    const editTypes = role === "office" && entries.some(entry => entry.status === "archived");
    const actions = [
      ...(role === "office" && isOpenProject(project) ? [button("Excel-Aufmaß und Word-Fotos importieren", "lbs-import", "primary", project.id)] : []),
      ...(editTypes ? [button("Abschottungsarten bearbeiten", "archive-types", "secondary", project.id)] : [])
    ];
    content = (actions.length ? '<div class="section-head item-actions">' + actions.join("") + "</div>" : "") + entryList(entries);
  }
  if (activeTab === "documents") {
    const generateReport = role === "office" && entries.some(isExecutionPosition)
      ? `<div class="section-head">${button("Ausführungsdokumentation als PDF erzeugen", "generate-execution-report", "secondary", project.id)}</div>` : "";
    content = generateReport + documentList(docs);
  }
  return `<div class="back">${button("Alle Projekte", "page", "quiet", "projects")}</div>
    <div class="intro"><div><p class="muted">${safe(project.code)}</p><h1>${safe(project.name)}</h1><p>${placeAndCustomer} · ${safe(project.status)}</p></div>
    ${role === "office" ? button("Projekt bearbeiten", "project-form", "secondary", project.id) : (isOpenProject(project) ? button("+ Aufmaß erfassen", "entry-form", "primary", project.id) : "")}</div>
    <nav class="tabs" aria-label="Projektbereiche">${tabs.map(([key, label]) => `<button class="tab" data-action="tab" data-id="${key}" ${activeTab === key ? 'aria-current="page"' : ""}>${label}</button>`).join("")}</nav>
    ${content}`;
}

function inputsView() {
  const entries = data.entries.filter(entry => workflowStatus(entry) !== "archived" && (queueFilter === "all" || workflowStatus(entry) === queueFilter))
    .sort((left, right) => Number(workflowStatus(left) === "checked") - Number(workflowStatus(right) === "checked"));
  return `<div class="intro"><div><h1>${role === "office" ? "Eingaben prüfen" : "Meine Eingaben"}</h1>
    <p>${role === "office" ? "Aufmaß und Fotos vor der Dokumenterstellung prüfen." : "Übermittelte Aufmaße und ihren Prüfstatus ansehen."}</p></div>
    ${role === "field" ? button("+ Aufmaß erfassen", "entry-form", "primary") : ""}</div>
    ${queueTabs([["all", "Alle"], ["pending", "Zur Prüfung"], ["checked", "Geprüft"]])}
    ${entries.length ? entryList(entries, true) : '<p class="empty">In dieser Ansicht gibt es keine Aufmaße.</p>'}`;
}

function outputsView() {
  const docs = visibleDocuments().filter(doc => {
    if (queueFilter === "all") return true;
    if (queueFilter === "archived") return doc.status === "archived";
    if (queueFilter === "shipping") return workflowStatus(doc) === "released" || (doc.status === "archived" && workflowStatus(doc) === "draft");
    return workflowStatus(doc) === queueFilter;
  });
  return `<div class="intro"><div><h1>${role === "office" ? "Ausgabe" : "Dokumentation"}</h1>
    <p>${role === "office" ? "Projekt-PDFs prüfen, freigeben und den Versand vorbereiten." : "Freigegebene Projektdokumentationen zum Nachlesen."}</p></div></div>
    ${role === "office" ? queueTabs([["all", "Alle"], ["draft", "Entwürfe"], ["shipping", "Versand vorbereiten"], ["released", "Versandbereit"], ["sent", "Versand simuliert"], ["archived", "Archiv"]]) : ""}
    ${!docs.length && queueFilter !== "all" ? '<p class="empty">In dieser Ansicht gibt es keine Dokumente.</p>' : documentList(docs, true)}`;
}

function queueTabs(filters) {
  return `<div class="queue-filters" role="group" aria-label="Nach Status filtern">${filters.map(([key, label]) =>
    `<button type="button" class="button secondary" data-action="filter" data-id="${key}" aria-pressed="${queueFilter === key}">${label}</button>`).join("")}</div>`;
}

function entryList(entries, showProject = false) {
  if (!entries.length) return '<div class="empty">Für dieses Projekt gibt es noch kein Aufmaß.</div>';
  return '<div class="stack">' + entries.map(entry => {
    const project = data.projects.find(item => item.id === entry.projectId);
    return `<article class="card item"><div><h3>${safe(entry.part)}</h3>
      <p>${showProject ? safe(project.name) + " · " : ""}${dimensions(entry)} · ${count(photoCount(entry), "Foto", "Fotos")}</p></div>
      <div class="item-actions">${entryBadge(entry)}${button(role === "office" && workflowStatus(entry) === "pending" ? "Prüfen" : "Ansehen", "entry", "secondary", entry.id)}</div></article>`;
  }).join("") + "</div>";
}

function visibleDocuments(projectId) {
  return data.documents.filter(doc =>
    (!projectId || doc.projectId === projectId) && (role === "office" || isReleasedDocumentation(doc))
  ).sort((left, right) => types.indexOf(left.type) - types.indexOf(right.type) || right.revision - left.revision);
}

function documentList(docs, showProject = false) {
  if (!docs.length) return `<div class="empty">${role === "office" ? "Sobald ein Aufmaß geprüft ist, erscheinen hier die automatisch erstellten Entwürfe." : "Es gibt noch keine freigegebene Dokumentation."}</div>`;
  return '<div class="stack">' + docs.map(doc => {
    const project = data.projects.find(item => item.id === doc.projectId);
    return `<article class="card item"><div><h3>${safe(doc.type)}</h3>
      <p>${showProject ? safe(project.name) + " · " : ""}${doc.status === "archived" ? "Ausführungsdokumentation" :
        (doc.pdfReference ? "Ausführungsdokumentation · " : "") + "Version " + doc.revision} · ${count(doc.entries.length, "Position", "Positionen")}</p></div>
      <div class="item-actions">${documentBadge(doc)}${button("Öffnen", "document", "secondary", doc.id)}</div></article>`;
  }).join("") + "</div>";
}

function showDialog(title, content) {
  clearPhotoUrls();
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${safe(title)}</h2><button type="button" class="button quiet" aria-label="Schließen" data-action="close">×</button></div>` + content;
  if (!dialog.open) dialog.showModal();
}

function clearPhotoUrls() {
  for (const url of photoUrls) URL.revokeObjectURL(url);
  photoUrls.clear();
}

dialog.addEventListener("close", () => {
  if (!dialog.open) clearPhotoUrls();
});

async function archiveFiles(mode, operation) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("tiva-archive", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("files", mode);
      transaction.onabort = () => reject(transaction.error);
      const result = operation(transaction.objectStore("files"));
      transaction.oncomplete = () => resolve(result?.result);
    });
  } finally {
    database.close();
  }
}

function archiveBlob(base64, type) {
  const bytes = Uint8Array.from(atob(base64), byte => byte.charCodeAt(0));
  return new Blob([bytes], { type });
}

function archiveDetails(fields) {
  return '<dl class="archive-details">' + Object.entries(fields).map(([label, value]) =>
    `<dt>${safe(label)}</dt><dd>${safe(value)}</dd>`).join("") + "</dl>";
}

function archiveImportForm() {
  showDialog("Archivprojekt importieren", `<form id="archive-form">
    <label class="field photo-picker">TIVA-Importdatei<input type="file" name="archive" accept=".json,application/json" required autofocus>
      <small>Die Daten und die PDF werden in diesem Browser gespeichert.</small></label>
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${button("Abbrechen", "close")}<button class="button primary" type="submit">Projekt importieren</button></div>
  </form>`);
}

function lbsImportForm(project) {
  showDialog("Excel-Aufmaß und Word-Fotos importieren", `<form id="lbs-import-form" data-id="${safe(project.id)}">
    <p class="muted">${safe(project.name)} · ${safe(project.code)}</p>
    <label class="field photo-picker">Excel-Aufmaß<input type="file" name="excel" accept=".xls,.xlsx" required autofocus></label>
    <label class="field photo-picker">Word-Fotodokumentation<input type="file" name="word" accept=".docx" required></label>
    <p class="muted">Format wie bei LBS St. Peter. TIVA ordnet die Fotos den Aufmaßpositionen zu und erstellt die Ausführungsdokumentation als PDF.</p>
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${button("Abbrechen", "close")}<button class="button primary" type="submit">Aufmaß und Fotos importieren</button></div>
  </form>`);
}

async function importLbsAttachments(form, excel, word) {
  const base = data;
  const storedBefore = localStorage.getItem(storageKey);
  const stillOpen = () => dialog.open && dialog.contains(form);
  const unchanged = () => data === base && localStorage.getItem(storageKey) === storedBefore;
  let imported;
  try {
    imported = await readLbsAttachments(excel, word);
  } catch (error) {
    if (stillOpen()) formError(error.message || "Die Anhänge konnten nicht gelesen werden.");
    return;
  }
  if (!stillOpen()) return;
  if (!unchanged()) return formError("Das Projekt wurde inzwischen geändert. Bitte lade TIVA neu und versuche es erneut.");
  const project = data.projects.find(item => item.id === form.dataset.id);
  if (!project || !isOpenProject(project)) return formError("Für den Import ist ein offenes Projekt erforderlich.");
  const existing = new Set(projectEntries(project.id).map(entry => entry.position?.replace(/\s+/g, "").toUpperCase()));
  const duplicate = imported.positions.find(({ entry }) => existing.has(entry.position.replace(/\s+/g, "")));
  if (duplicate) return formError(duplicate.entry.position + " ist in diesem Projekt bereits vorhanden.");
  const files = new Map();
  const next = structuredClone(base);
  const reportProject = next.projects.find(item => item.id === project.id);
  reportProject.customer ||= imported.customer;
  reportProject.metadata = { ...imported.metadata, ...reportProject.metadata };
  for (const { entry, photo } of imported.positions) {
    const id = newId();
    const photoKey = project.id + ":" + id;
    files.set(photoKey, photo);
    next.entries.push({ ...entry, id, projectId: project.id, part: [entry.position, entry.room, entry.opening].join(" · "),
      photos: [], photoKey, status: "pending" });
  }
  let report;
  try {
    report = await stageExecutionReport(next, reportProject, files);
    if (!stillOpen()) return;
    if (!unchanged()) return formError("Das Projekt wurde inzwischen geändert. Bitte lade TIVA neu und versuche es erneut.");
    await writeArchiveFiles(files);
  } catch (error) {
    if (stillOpen()) formError(executionReportError(error));
    return;
  }
  if (!stillOpen() || !unchanged()) {
    await removeArchiveFiles(files);
    if (stillOpen()) formError("Das Projekt wurde inzwischen geändert. Bitte lade TIVA neu und versuche es erneut.");
    return;
  }
  const message = imported.positions.length + " Positionen mit " + imported.positions.length + " Fotos importiert. Die PDF liegt unter Ausgabe.";
  if (save(next, message)) {
    if (report.replaced) await removeArchiveFiles(new Map([[report.replaced.fileKey, null]]));
  } else {
    await removeArchiveFiles(files);
    if (stillOpen()) formError("Die Aufmaßpositionen konnten nicht gespeichert werden.");
  }
}

function executionReportError(error) {
  if (error?.message?.includes("WinAnsi cannot encode")) return "Die PDF-Vorlage unterstützt ein Zeichen in den Projektdaten nicht.";
  if (error instanceof Error && /^(?:Die |Das |Der )/.test(error.message)) return error.message;
  return "Die Ausführungsdokumentation konnte nicht erstellt oder gespeichert werden.";
}

async function stageExecutionReport(next, project, files) {
  const entries = next.entries.filter(entry => entry.projectId === project.id && isExecutionPosition(entry));
  if (!entries.length) throw new Error("Für dieses Projekt fehlen Aufmaßpositionen mit zugeordneten Fotos.");
  if (new Set(entries.map(entry => entry.position)).size !== entries.length) {
    throw new Error("Die Ausführungsdokumentation enthält doppelte Positionsnummern.");
  }
  const photos = new Map();
  const keysToRead = entries.map(entry => entry.photoKey).filter(key => !files.has(key));
  if (keysToRead.length) {
    await archiveFiles("readonly", store => {
      for (const key of keysToRead) {
        const request = store.get(key);
        request.onsuccess = () => photos.set(key, request.result);
      }
    });
  }
  const positions = entries.map(entry => ({ entry, photo: files.get(entry.photoKey) ?? photos.get(entry.photoKey) }));
  const pdf = await makeExecutionReport(project, positions);
  const fileKey = project.id + ":ausfuehrungsdokumentation:" + newId();
  const documents = next.documents.filter(doc => doc.projectId === project.id && doc.type === "Dokumentation");
  let doc = documents.find(doc => doc.status === "draft" && doc.pdfReference);
  const replaced = doc?.pdfReference;
  if (!doc) {
    const revision = Math.max(0, ...documents.map(doc => doc.revision)) + 1;
    doc = { id: newId(), projectId: project.id, type: "Dokumentation", status: "draft", revision };
    next.documents.unshift(doc);
  }
  const code = project.code.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  doc.entries = entries.map(entry => entry.id);
  doc.pdfReference = { name: code + "_Ausfuehrungsdokumentation_V" + doc.revision + ".pdf", fileKey };
  files.set(fileKey, pdf);
  return { doc, replaced };
}

async function generateExecutionReport(project, trigger) {
  if (!project || trigger.disabled) return;
  trigger.disabled = true;
  const base = data;
  const storedBefore = localStorage.getItem(storageKey);
  const unchanged = () => data === base && localStorage.getItem(storageKey) === storedBefore;
  const files = new Map();
  const next = structuredClone(base);
  try {
    const report = await stageExecutionReport(next, project, files);
    if (!unchanged()) return announce("Das Projekt wurde inzwischen geändert. Bitte lade TIVA neu.");
    await writeArchiveFiles(files);
    if (!unchanged()) {
      await removeArchiveFiles(files);
      return announce("Das Projekt wurde inzwischen geändert. Bitte lade TIVA neu.");
    }
    if (!save(next, "Ausführungsdokumentation als PDF erstellt.")) {
      await removeArchiveFiles(files);
      return;
    }
    if (report.replaced) await removeArchiveFiles(new Map([[report.replaced.fileKey, null]]));
    if (role === "office" && activeProject === project.id && activeTab === "documents") documentDetail(report.doc);
  } catch (error) {
    announce(executionReportError(error));
  } finally {
    trigger.disabled = false;
  }
}

function validArchive(archive) {
  const isText = value => typeof value === "string" && value.trim().length > 0 && value.length <= 250;
  const validMetadata = fields => fields && typeof fields === "object" && !Array.isArray(fields) &&
    Object.keys(fields).length <= 25 && Object.entries(fields).every(([label, value]) => isText(label) && isText(value));
  const validEntry = entry => entry && ["position", "room", "opening", "originalMeasure", "area", "systemType"].every(key => isText(entry[key])) &&
    (entry.band === "" || isText(entry.band)) && (!entry.note || isText(entry.note)) && (!entry.originalSystemType || isText(entry.originalSystemType)) &&
    Number.isSafeInteger(entry.quantity) && entry.quantity > 0 &&
    Array.isArray(entry.photos) && entry.photos.length === 1 && typeof entry.photos[0] === "string" && jpegData.test(entry.photos[0]);
  const validPdf = pdf => pdf && isText(pdf.name) && typeof pdf.base64 === "string" &&
    pdf.base64.length % 4 === 0 && /^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(pdf.base64);
  const { project, entries, reference, standardReference } = archive ?? {};
  return archive?.format === "tiva-archive-v1" && project &&
    ["code", "name", "place", "customer"].every(key => isText(project[key])) && validMetadata(project.metadata) &&
    Array.isArray(entries) && entries.length && entries.every(validEntry) &&
    new Set(entries.map(entry => entry.position)).size === entries.length &&
    validPdf(reference) && (standardReference === undefined || validPdf(standardReference));
}

function stageArchivePdf(files, projectId, label, pdf) {
  const fileKey = projectId + ":" + label + ":" + newId();
  files.set(fileKey, archiveBlob(pdf.base64, "application/pdf"));
  return { name: pdf.name, fileKey };
}

function stageArchive(next, files, archive) {
  const projectId = newId();
  const { code, name, place, customer, metadata } = archive.project;
  const reopenedForWorkflow = reopenedProjectCodes.has(code);
  const entries = archive.entries.map(({ position, room, opening, quantity, systemType, originalSystemType, originalMeasure, area, band, note, photos }) => {
    const id = newId();
    const photoKey = projectId + ":" + id;
    files.set(photoKey, archiveBlob(photos[0].split(",")[1], "image/jpeg"));
    return { id, projectId, part: [position, room, opening].join(" · "), position, room, opening,
      originalMeasure, quantity, systemType, originalSystemType, area, band, note, photos: [], photoKey, status: "archived",
      ...(reopenedForWorkflow ? { workflowStatus: "pending" } : {}) };
  });
  const doc = {
    id: newId(), type: "Dokumentation", projectId, revision: 1, status: "archived",
    entries: entries.map(entry => entry.id), reference: stageArchivePdf(files, projectId, "pdf", archive.reference),
    ...(reopenedForWorkflow ? { workflowStatus: "draft" } : {})
  };
  if (archive.standardReference) {
    doc.standardReference = stageArchivePdf(files, projectId, "standard-pdf", archive.standardReference);
  }
  next.projects.unshift({ id: projectId, code, name, place, customer, metadata,
    status: reopenedForWorkflow ? "Aktiv" : "Archiviert",
    ...(reopenedForWorkflow ? { reopenedForWorkflow, archiveWorkflowPrepared: true } : {}) });
  for (const entry of entries) next.entries.push(entry);
  next.documents.push(doc);
  return projectId;
}

async function writeArchiveFiles(files) {
  return archiveFiles("readwrite", store => {
    for (const [key, file] of files) store.put(file, key);
  });
}

// --- Eigene PC-Projekte (z. B. LBS St. Peter) fürs Handy: PC legt sie ab, das Handy übernimmt sie. ---
const pcProjectsKey = "tiva-pc-projects";
const projectFileKeys = (entries, documents) => [
  ...entries.map(entry => entry.photoKey),
  ...documents.flatMap(doc => [doc.reference?.fileKey, doc.standardReference?.fileKey, doc.pdfReference?.fileKey])
].filter(Boolean);
const isOwnPcProject = project => !reopenedProjectCodes.has(String(project.code).toUpperCase());

async function sha1Hex(text) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function readArchiveFiles(keys) {
  const found = new Map();
  if (!keys.length) return found;
  await archiveFiles("readonly", store => {
    for (const key of keys) {
      const request = store.get(key);
      request.onsuccess = () => { if (request.result) found.set(key, request.result); };
    }
  });
  return found;
}

let projectPush = null;
let projectPushAgain = false;
function publishProjects() {
  if (!desktopPage) return;
  if (projectPush) {
    projectPushAgain = true;
    return;
  }
  projectPush = (async () => {
    try {
      const response = await fetch("/wlan-projekte.json", { cache: "no-store", redirect: "error" });
      if (!response.ok) return;
      const published = (await response.json()).projects ?? {};
      const source = data;
      const own = source.projects.filter(isOwnPcProject);
      for (const project of own) {
        const entries = source.entries.filter(entry => entry.projectId === project.id);
        const documents = source.documents.filter(doc => doc.projectId === project.id);
        const sig = await sha1Hex(JSON.stringify({ project, entries, documents }));
        if (published[project.code] === sig) continue;
        const blobs = await readArchiveFiles(projectFileKeys(entries, documents));
        const files = {};
        for (const [key, blob] of blobs) files[key] = { type: blob.type || "application/octet-stream", base64: await blobToBase64(blob) };
        await fetch("/wlan-projekt?sig=" + sig, {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", redirect: "error",
          body: JSON.stringify({ format: "tiva-projekt-v1", project, entries, documents, files })
        });
      }
      await fetch("/wlan-projekte-liste", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", redirect: "error",
        body: JSON.stringify({ codes: own.map(project => project.code) })
      });
    } catch {
      // Ohne WLAN-Dienst gibt es nichts abzulegen; der nächste Speichervorgang versucht es erneut.
    } finally {
      projectPush = null;
      if (projectPushAgain) {
        projectPushAgain = false;
        publishProjects();
      }
    }
  })();
}

async function fetchFromPc(route, token) {
  try {
    const response = await fetch(wlanBase + route, {
      headers: { Authorization: (/^[0-9]{8}$/.test(token) ? "Pairing " : "Bearer ") + token },
      cache: "no-store",
      redirect: "error",
      ...(AbortSignal.timeout ? { signal: AbortSignal.timeout(120000) } : {})
    });
    return response.status === 200 ? await response.json() : null;
  } catch {
    return null;
  }
}

// Übernimmt geänderte PC-Projekte in `next`; neue Dateien kommen in `files`, alte in `superseded`.
// Ergebnis: neue Zuordnung Projektkürzel → Stand, oder null, wenn sich nichts geändert hat.
async function applyPcProjects(next, files, superseded, token) {
  const index = await fetchFromPc("/wlan-projekte.json", token);
  if (index?.format !== "tiva-projekte-v1" || typeof index.projects !== "object" || !index.projects) return null;
  let known;
  try {
    known = JSON.parse(localStorage.getItem(pcProjectsKey)) ?? {};
  } catch {
    known = {};
  }
  const result = { ...known };
  let changed = false;
  const findProject = code => next.projects.find(project => project.code.toLowerCase() === code.toLowerCase());
  const removeCopy = project => {
    const oldEntries = next.entries.filter(entry => entry.projectId === project.id && entry.pcCopy);
    const oldDocuments = next.documents.filter(doc => doc.projectId === project.id);
    for (const key of projectFileKeys(oldEntries, oldDocuments)) superseded.set(key, null);
    next.entries = next.entries.filter(entry => !(entry.projectId === project.id && entry.pcCopy));
    next.documents = next.documents.filter(doc => doc.projectId !== project.id);
    next.projects = next.projects.filter(item => item !== project);
    return next.entries.filter(entry => entry.projectId === project.id); // am Handy erfasste Aufmaße bleiben
  };
  for (const [code, sig] of Object.entries(index.projects)) {
    if (typeof code !== "string" || !/^[a-f0-9]{40}$/.test(sig ?? "")) continue;
    const existing = findProject(code);
    if (known[code] === sig && existing) continue;
    const bundle = await fetchFromPc("/wlan-projekt/" + sig + ".json", token);
    if (bundle?.format !== "tiva-projekt-v1" || bundle.project?.code?.toLowerCase() !== code.toLowerCase() ||
        typeof bundle.project.id !== "string" || !Array.isArray(bundle.entries) || !Array.isArray(bundle.documents)) continue;
    const present = new Set(projectFileKeys(next.entries, next.documents));
    const localEntries = existing ? removeCopy(existing) : [];
    const project = bundle.project;
    next.projects.unshift(project);
    for (const entry of bundle.entries) next.entries.push({ ...entry, projectId: project.id, pcCopy: true });
    for (const entry of localEntries) entry.projectId = project.id;
    for (const doc of bundle.documents) next.documents.push({ ...doc, projectId: project.id });
    for (const key of projectFileKeys(bundle.entries, bundle.documents)) {
      superseded.delete(key);
      const file = bundle.files?.[key];
      if (!present.has(key) && file && typeof file.base64 === "string") files.set(key, archiveBlob(file.base64, file.type || "application/octet-stream"));
    }
    result[code] = sig;
    changed = true;
  }
  for (const code of Object.keys(known)) {
    if (code in index.projects) continue;
    const existing = findProject(code);
    if (existing) {
      const orphans = new Set(removeCopy(existing));
      next.entries = next.entries.filter(entry => !orphans.has(entry));
    }
    delete result[code];
    changed = true;
  }
  return changed ? result : null;
}

async function importArchive(form, file) {
  let archive;
  try {
    if (!file || file.size > 20_000_000) throw new Error("Ungültige Dateigröße");
    archive = JSON.parse(await file.text());
  } catch {
    if (dialog.contains(form)) formError("Die Importdatei konnte nicht gelesen werden.");
    return;
  }
  if (!dialog.open || !dialog.contains(form)) return;
  if (!validArchive(archive)) {
    return formError("Die Datei entspricht keinem vollständigen TIVA-Archivprojekt.");
  }
  const code = archive.project.code.toLowerCase();
  if (data.projects.some(item => item.code.toLowerCase() === code)) {
    return formError("Dieses Projekt ist bereits vorhanden.");
  }
  const files = new Map();
  const base = data;
  const next = structuredClone(base);
  let projectId;
  try {
    projectId = stageArchive(next, files, archive);
    await writeArchiveFiles(files);
  } catch {
    if (dialog.contains(form)) formError("Die Archivdateien konnten in diesem Browser nicht gespeichert werden.");
    return;
  }
  if (!dialog.open || !dialog.contains(form) || data !== base) {
    await removeArchiveFiles(files);
    if (dialog.open && dialog.contains(form)) formError("Das Archiv wurde geändert. Bitte versuche es erneut.");
    return;
  }
  if (save(next, "Archivprojekt mit " + count(archive.entries.length, "Position", "Positionen") + " importiert.")) {
    activeProject = projectId;
    activeTab = "entries";
    render();
  } else {
    await removeArchiveFiles(files);
  }
}

async function removeArchiveFiles(files) {
  try {
    await archiveFiles("readwrite", store => {
      for (const key of files.keys()) store.delete(key);
    });
  } catch {
    // Files without a saved project reference are never displayed.
  }
}

// silent: Abgleich beim Start der Handy-App – ohne Dialog, Fehler (PC aus, anderes WLAN) werden ignoriert.
async function loadWlanArchive(token, { restoreMissing = false, silent = false } = {}) {
  if (!silent) showDialog("TIVA-Archiv laden", '<p id="wlan-archive-progress" role="status">Die drei Projekte werden in diesem Browser gespeichert …</p>');
  const progress = silent ? null : dialog.querySelector("#wlan-archive-progress");
  const dialogActive = () => silent ? !dialog.open : dialog.open && dialog.contains(progress);
  const files = new Map();
  const superseded = new Map();
  let changed = false;
  try {
    const savedBefore = restoreMissing ? localStorage.getItem(storageKey) : null;
    if (restoreMissing) token = await requestWlanPairingCode();
    const response = await fetch(wlanBase + "/wlan-archiv.json", {
      headers: { Authorization: (/^[0-9]{8}$/.test(token) ? "Pairing " : "Bearer ") + token },
      cache: "no-store",
      redirect: "error",
      ...(silent && AbortSignal.timeout ? { signal: AbortSignal.timeout(15000) } : {})
    });
    if (!response.ok) {
      if (silent && response.status === 404) localStorage.removeItem(pcTokenKey);
      throw new Error("Der Zugangscode oder WLAN-Link ist ungültig oder abgelaufen.");
    }
    const deviceToken = response.headers.get("X-TIVA-Archive-Token");
    if (nativeApp && deviceToken && /^[a-f0-9]{48}$/.test(deviceToken)) localStorage.setItem(pcTokenKey, deviceToken);
    const archives = await response.json();
    if (!Array.isArray(archives) || archives.length !== 3 ||
        !archives.every(archive => validArchive(archive) && archive.standardReference) ||
        new Set(archives.map(archive => archive.project.code.toLowerCase())).size !== archives.length) {
      throw new Error("Die Projekte konnten nicht aus dem WLAN-Archiv gelesen werden.");
    }
    if (!dialogActive()) return;
    const base = data;
    const next = JSON.parse(JSON.stringify(base));
    for (const archive of archives) {
      const existing = next.projects.find(project => project.code.toLowerCase() === archive.project.code.toLowerCase());
      if (!existing) {
        stageArchive(next, files, archive);
        changed = true;
        continue;
      }
      if (restoreMissing) continue;
      const doc = next.documents.find(item => item.projectId === existing.id && item.status === "archived");
      const entries = next.entries.filter(entry => entry.projectId === existing.id && entry.status === "archived");
      if (!doc || entries.length !== archive.entries.length ||
          !archive.entries.every(incoming => entries.some(entry => entry.position === incoming.position && photoCount(entry)))) {
        throw new Error("Ein gleichnamiges Projekt ist bereits mit anderen Aufmaßen vorhanden.");
      }
      const oldKey = doc.standardReference?.fileKey;
      if (doc.standardReference?.name === archive.standardReference.name && oldKey) continue;
      if (oldKey && oldKey !== doc.reference.fileKey) superseded.set(oldKey, null);
      doc.standardReference = stageArchivePdf(files, existing.id, "standard-pdf", archive.standardReference);
      changed = true;
      if (doc.workflowStatus) {
        doc.workflowStatus = "draft";
        delete doc.recipient;
        delete doc.projectSnapshot;
      }
    }
    let pcProjects = null;
    if (!restoreMissing) {
      const standToken = deviceToken && /^[a-f0-9]{48}$/.test(deviceToken) ? deviceToken : token;
      // Eigene Projekte des PCs (z. B. LBS St. Peter) samt Fotos und PDFs übernehmen.
      if (!silent) progress.textContent = "Projekte vom PC werden übernommen …";
      pcProjects = await applyPcProjects(next, files, superseded, standToken);
      if (pcProjects) changed = true;
      // Bearbeitungsstand vom PC übernehmen (z. B. bereits geprüfte Aufmaße).
      if (applyStand(next, await fetchStand(standToken))) changed = true;
      if (!dialogActive()) return;
    }
    if (silent && !changed) {
      announce("Mit dem PC abgeglichen · alles aktuell.");
      return;
    }
    await writeArchiveFiles(files);
    if (!dialogActive() || data !== base) {
      await removeArchiveFiles(files);
      return;
    }
    if (restoreMissing && localStorage.getItem(storageKey) !== savedBefore) {
      await removeArchiveFiles(files);
      throw new Error("Die Projekte wurden in einem anderen Tab geändert. Lade TIVA neu und versuche es erneut.");
    }
    if (!save(next, silent ? "Neue Daten vom PC übernommen." : "Die Projekte vom PC sind verfügbar.")) {
      await removeArchiveFiles(files);
      throw new Error("Der Browser hat die Projekte nicht gespeichert. Öffne den WLAN-Link erneut.");
    }
    if (pcProjects) localStorage.setItem(pcProjectsKey, JSON.stringify(pcProjects));
    history.replaceState(null, "", "/");
    if (superseded.size) await removeArchiveFiles(superseded);
  } catch (error) {
    if (silent) {
      announce("PC nicht erreichbar · gespeicherter Stand wird angezeigt.");
      return;
    }
    if (dialog.open && dialog.contains(progress)) {
      progress.textContent = restoreMissing
        ? "Die fehlenden Projekte konnten nicht geladen werden. Schließe dieses Fenster und lade TIVA neu."
        : error.name === "TimeoutError" || error instanceof TypeError
        ? "Das WLAN-Archiv ist gerade nicht erreichbar. Öffne den Link im selben WLAN erneut."
        : error.message;
    }
  }
}

async function restoreDesktopArchive() {
  const restore = async () => {
    data = readProjects();
    if (desktopArchiveMissing()) await loadWlanArchive(null, { restoreMissing: true });
    else render();
  };
  if (navigator.locks) await navigator.locks.request("tiva-desktop-archive", restore);
  else await restore();
}

function projectForm(id) {
  const current = data.projects.find(project => project.id === id);
  const nextNumber = data.projects.length + 41;
  showDialog(current ? "Projekt bearbeiten" : "Projekt anlegen", `<form id="project-form" data-id="${safe(id)}">
    <div class="fields">
      <label class="field">Projektname<input name="name" required maxlength="100" value="${safe(current?.name)}" autofocus></label>
      <label class="field">Projektkürzel<input name="code" required maxlength="25" value="${safe(current?.code ?? "P-260" + nextNumber)}"></label>
      <label class="field">Ort<input name="place" required maxlength="80" value="${safe(current?.place)}"></label>
      <label class="field">Kunde <small>Optional</small><input name="customer" maxlength="100" value="${safe(current?.customer)}"></label>
      <label class="field">Projektstatus<select name="status">${states.map(status => `<option ${status === current?.status ? "selected" : ""}>${status}</option>`).join("")}</select></label>
    </div><p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${button("Abbrechen", "close")}<button class="button primary" type="submit">Projekt speichern</button></div>
  </form>`);
}

function entryForm(id) {
  showDialog("Aufmaß erfassen", `<form id="entry-form"><div class="fields">
    <label class="field">Projekt<select name="projectId" required autofocus>${data.projects.filter(isOpenProject).map(project =>
      `<option value="${safe(project.id)}" ${project.id === id ? "selected" : ""}>${safe(project.name)}</option>`).join("")}</select></label>
    <label class="field">Raum oder Bauteil<input name="part" required maxlength="100" placeholder="z. B. EG · Tür zum Technikraum"></label>
    <div class="dimensions">
      <label class="field">Breite (mm)<input type="number" name="width" min="1" max="999999" step="1" inputmode="numeric" required></label>
      <label class="field">Höhe (mm)<input type="number" name="height" min="1" max="999999" step="1" inputmode="numeric" required></label>
      <label class="field">Stückzahl<input type="number" name="quantity" min="1" max="99999" step="1" inputmode="numeric" value="1" required></label>
    </div>
    <label class="field photo-picker">Fotos<input type="file" name="photos" accept="image/*" multiple required><small>Bis zu drei Fotos pro Aufmaß. Am Handy kannst du die Kamera oder deine Galerie verwenden.</small></label>
    <label class="field">Notiz <small>Optional</small><textarea name="note" rows="2" maxlength="500"></textarea></label>
  </div><p class="error" id="form-error" role="alert" hidden></p>
  <div class="dialog-actions">${button("Abbrechen", "close")}<button type="submit" class="button primary">Aufmaß übermitteln</button></div></form>`);
}

function photosMarkup(photos, archived = false) {
  const images = photos.filter(photo => jpegData.test(photo));
  return images.length ? `<div class="photos${archived ? " archive-photo" : ""}">${images.map((photo, index) => `<img src="${photo}" alt="Aufmaßfoto ${index + 1}">`).join("")}</div>` : '<p class="muted">Für diese Position sind keine Fotos hinterlegt.</p>';
}

function entryPhotosMarkup(entry) {
  return entry.photoKey
    ? `<div data-photo-key="${safe(entry.photoKey)}"><p class="muted">Foto wird geladen …</p></div>`
    : photosMarkup(entry.photos, entry.status === "archived");
}

function loadDialogPhotos() {
  for (const container of dialog.querySelectorAll("[data-photo-key]")) {
    loadStoredPhoto(container.dataset.photoKey, container);
  }
}

function entryDetail(entry) {
  const project = data.projects.find(item => item.id === entry.projectId);
  const actions = role === "office" && workflowStatus(entry) === "pending" ? button("Prüfung abschließen", "check", "primary", entry.id) : "";
  showDialog("Aufmaß", `<p class="muted">${safe(project.name)} · ${safe(project.code)}</p><h3>${safe(entry.part)}</h3>
    <p>${dimensions(entry)}</p><p>${entryBadge(entry)}</p>
    ${entry.position ? archiveDetails({
      "Abschottungsart": entry.systemType,
      ...(entry.originalSystemType ? { "Typ in der Quelle": entry.originalSystemType } : {}),
      "Fläche laut Aufmaß": entry.area,
      ...(entry.band ? { "Brandschutzband": entry.band } : {})
    }) : ""}
    ${entry.note ? '<h3>Notiz</h3><p>' + safe(entry.note) + "</p>" : ""}
    <h3>Fotos</h3>${entryPhotosMarkup(entry)}
    <div class="dialog-actions">${button("Schließen", "close")}${actions}</div>`);
  loadDialogPhotos();
}

async function loadStoredPhoto(key, container) {
  try {
    const file = await archiveFiles("readonly", store => store.get(key));
    if (!file) throw new Error("Foto fehlt");
    if (!dialog.open || !container.isConnected) return;
    const url = URL.createObjectURL(file);
    photoUrls.add(url);
    const image = document.createElement("img");
    image.src = url;
    image.alt = "Aufmaßfoto 1";
    container.className = "photos archive-photo";
    container.replaceChildren(image);
  } catch {
    if (container.isConnected) container.textContent = "Das Foto konnte nicht geladen werden.";
  }
}

function checkEntry(entry) {
  if (workflowStatus(entry) !== "pending") return;
  const next = structuredClone(data);
  const checked = next.entries.find(item => item.id === entry.id);
  if (entry.status === "archived") {
    checked.workflowStatus = "checked";
    save(next, "Aufmaß geprüft.");
    return;
  }
  checked.status = "checked";
  const checkedIds = next.entries.filter(item => item.projectId === entry.projectId && item.status === "checked").map(item => item.id);
  const generatedIds = new Set(next.documents.filter(doc => doc.projectId === entry.projectId && doc.pdfReference).flatMap(doc => doc.entries));
  for (const type of types) {
    const matching = next.documents.filter(doc => doc.projectId === entry.projectId && doc.type === type);
    if (type === "Dokumentation" && generatedIds.has(entry.id)) continue;
    const includedIds = type === "Dokumentation" ? checkedIds.filter(id => !generatedIds.has(id)) : checkedIds;
    const draft = matching.find(doc => doc.status === "draft" && !doc.pdfReference);
    if (draft) {
      draft.entries = includedIds;
    } else {
      const revision = Math.max(0, ...matching.map(doc => doc.revision)) + 1;
      next.documents.unshift({ id: newId(), type, projectId: entry.projectId, revision, status: "draft", entries: includedIds });
    }
  }
  save(next, "Aufmaß geprüft. Die Dokumententwürfe wurden aktualisiert.");
}

function documentDetail(doc) {
  if (role === "field" && !isReleasedDocumentation(doc)) return;
  const project = doc.projectSnapshot ?? data.projects.find(item => item.id === doc.projectId);
  const entries = doc.entries.map(id => data.entries.find(entry => entry.id === id)).filter(Boolean);
  if (doc.pdfReference) {
    const status = workflowStatus(doc);
    const actions = [button("PDF herunterladen", "execution-report-pdf", "primary", doc.id)];
    if (role === "office" && status === "draft") actions.push(button("Freigeben", "release", "secondary", doc.id));
    if (role === "office" && status === "released") actions.push(button("Versand simulieren", "send-form", "secondary", doc.id));
    showDialog("Ausführungsdokumentation", `<h3>${safe(project.name)}</h3>
      <p>Version ${doc.revision} · ${count(entries.length, "Position", "Positionen")} ·
        ${entries.reduce((sum, entry) => sum + entry.quantity, 0)} Stück · ${count(entries.length, "Foto", "Fotos")}</p>
      <p>${documentBadge(doc)}</p><p class="archive-reference muted">${safe(doc.pdfReference.name)}</p>
      <div class="dialog-actions">${actions.join("")}${button("Schließen", "close")}</div>`);
    return;
  }
  if (doc.status === "archived") {
    const status = workflowStatus(doc);
    const pdfActions = [doc.standardReference
      ? button("Aktuelle Standard-PDF herunterladen", "archive-standard-pdf", "primary", doc.id)
      : button("PDF herunterladen", "archive-pdf", "primary", doc.id)];
    if (role === "office") {
      if (doc.standardReference) pdfActions.push(button("Original-PDF herunterladen", "archive-pdf", "quiet", doc.id));
      pdfActions.push(button(doc.standardReference ? "Standard-PDF ersetzen" : "Standard-PDF ablegen", "archive-standard-form", "secondary", doc.id));
      if (status === "draft") pdfActions.push(button("Freigeben", "release", "primary", doc.id));
      if (status === "released") pdfActions.push(button("Versand simulieren", "send-form", "primary", doc.id));
    }
    showDialog("Ausführungsdokumentation", `<h3>${safe(project.name)}</h3>
      <p>${count(entries.length, "Position", "Positionen")} · ${entries.reduce((sum, entry) => sum + entry.quantity, 0)} Stück · ${count(entries.reduce((sum, entry) => sum + photoCount(entry), 0), "Foto", "Fotos")}</p>
      <p>${documentBadge(doc)}${status === "draft" ? " · PDF wartet auf Prüfung und Freigabe." : ""}</p>
      ${doc.standardReference ? `<p class="archive-reference muted">Standardfassung: ${safe(doc.standardReference.name)}</p>` : ""}
      <p class="archive-reference muted">Original: ${safe(doc.reference.name)}</p>
      <div class="dialog-actions">${pdfActions.join("")}${button("Schließen", "close")}</div>`);
    return;
  }
  const priced = doc.type === "Angebot" || doc.type === "Rechnung";
  const total = entries.reduce((sum, entry) => sum + entry.quantity * demoRate, 0);
  const actions = [];
  if (role === "office" && doc.status === "draft") actions.push(button("Freigeben", "release", "primary", doc.id));
  if (role === "office" && doc.status === "released") actions.push(button("Versand simulieren", "send-form", "primary", doc.id));
  if (doc.status !== "draft") actions.push(button("Drucken / PDF", "print"));
  showDialog(doc.type, `<div class="print-hide">${documentBadge(doc)}${role === "office" && doc.recipient ? ' <span class="muted">' + safe(doc.recipient) + "</span>" : ""}</div>
    <article class="document">
      <div class="brand-print"><img src="tiva-flamme.png" alt="TIVA"></div>
      <h3>${safe(doc.type)} · ${safe(project.code)}</h3>
      <p>${safe(project.name)} · ${safe(project.place)}<br>${project.customer ? "Kunde " + safe(project.customer) + " · " : ""}Version ${doc.revision}<br>Muster aus dem TIVA-Prototyp</p>
      <h3>${doc.type === "Lieferschein" ? "Lieferpositionen" : "Aufmaßpositionen"}</h3>
      <ul>${entries.map(entry => `<li><strong>${safe(entry.part)}</strong><br>${dimensions(entry)}
        ${priced ? "<br>" + money.format(entry.quantity * demoRate) : ""}
        ${doc.type === "Dokumentation" ? (entry.note ? "<p>" + safe(entry.note) + "</p>" : "") + entryPhotosMarkup(entry) : ""}
      </li>`).join("")}</ul>
      ${priced ? "<p><strong>Musterbetrag " + money.format(total) + "</strong><br><small>Für die Vorschau gilt ein Beispielpreis von " + money.format(demoRate) + " je Stück.</small></p>" : ""}
    </article>
    <div class="dialog-actions">${button("Schließen", "close")}${actions.join("")}</div>`);
  loadDialogPhotos();
}

function archiveStandardForm(doc) {
  const action = doc.standardReference ? "PDF ersetzen" : "PDF ablegen";
  showDialog(doc.standardReference ? "Standard-PDF ersetzen" : "Standard-PDF ablegen", `<form id="archive-standard-form" data-id="${safe(doc.id)}">
    <label class="field photo-picker">Standardisierte PDF<input type="file" name="standard" accept=".pdf,application/pdf" required autofocus></label>
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${button("Zurück", "document", "secondary", doc.id)}<button class="button primary" type="submit">${action}</button></div>
  </form>`);
}

async function saveArchiveStandard(form, file) {
  const previous = data.documents.find(doc => doc.id === form.dataset.id && doc.status === "archived");
  if (!previous) return formError("Die archivierte Dokumentation wurde nicht gefunden.");
  const fileKey = previous.projectId + ":standard-pdf:" + newId();
  const files = new Map([[fileKey, file]]);
  try {
    if (!file || file.size > 20_000_000 || await file.slice(0, 5).text() !== "%PDF-") {
      return formError("Bitte wähle eine PDF-Datei bis 20 MB aus.");
    }
    if (!dialog.open || !dialog.contains(form)) return;
    await archiveFiles("readwrite", store => store.add(file, fileKey));
  } catch {
    if (dialog.contains(form)) formError("Die PDF konnte nicht gespeichert werden.");
    return;
  }
  if (!dialog.open || !dialog.contains(form)) {
    await removeArchiveFiles(files);
    return;
  }
  const next = structuredClone(data);
  const document = next.documents.find(doc => doc.id === previous.id);
  document.standardReference = { name: file.name, fileKey };
  if (document.workflowStatus) {
    document.workflowStatus = "draft";
    delete document.recipient;
    delete document.projectSnapshot;
  }
  if (save(next, "Standard-PDF im Archiv abgelegt.")) {
    documentDetail(document);
    if (previous.standardReference?.fileKey) await removeArchiveFiles(new Map([[previous.standardReference.fileKey, null]]));
  } else {
    await removeArchiveFiles(files);
  }
}

function archiveTypesForm(projectId) {
  const entries = projectEntries(projectId).filter(entry => entry.status === "archived");
  if (!entries.length) return;
  showDialog("Abschottungsarten bearbeiten", `<form id="archive-types-form" data-id="${safe(projectId)}">
    <div class="fields">${entries.map(entry => `<label class="field">${safe(entry.position ?? entry.part)}
      <input name="${safe(entry.id)}" value="${safe(entry.systemType)}" required maxlength="150"></label>`).join("")}</div>
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${button("Abbrechen", "close")}<button class="button primary" type="submit">Korrekturen speichern</button></div>
  </form>`);
}
function updateDocument(doc, status, recipient) {
  const next = structuredClone(data);
  const target = next.documents.find(item => item.id === doc.id);
  if (doc.status === "archived") target.workflowStatus = status;
  else target.status = status;
  if (status === "released") target.projectSnapshot = next.projects.find(project => project.id === doc.projectId);
  if (recipient) target.recipient = recipient;
  if (save(next, status === "sent" ? "Versand an " + recipient + " simuliert." : doc.type + " freigegeben.")) {
    documentDetail(target);
  }
}

function sendForm(doc) {
  showDialog("Versand simulieren", `<p>${safe(doc.type)} · Version ${doc.revision}</p>
    <form id="send-form" data-id="${safe(doc.id)}">
      <label class="field">E-Mail-Adresse<input type="email" name="recipient" placeholder="z. B. kunde@example.com" required autofocus></label>
      <div class="dialog-actions">${button("Zurück zum Dokument", "document", "secondary", doc.id)}<button class="button primary" type="submit">Versand bestätigen</button></div>
    </form>`);
}

async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, 840 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function formError(message) {
  const error = dialog.querySelector("#form-error");
  if (error) {
    error.hidden = false;
    error.textContent = message;
  }
}

function wlanArchiveForm() {
  const pcField = nativeApp
    ? `<label class="field">PC-Adresse im WLAN (steht im Titel der TIVA-Desktop-App)<input name="pc" type="text" required inputmode="decimal" autocomplete="off" placeholder="z. B. 192.168.1.20" value="${safe(localStorage.getItem(pcAddressKey) ?? "")}"></label>`
    : "";
  showDialog("Projektarchiv öffnen", `<form id="wlan-archive-form">
    ${pcField}
    <label class="field">${nativeApp ? "Verbindungscode (am PC unter „Handy verbinden“)" : "Zugangscode oder Handy-Link"}<input name="access" type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" autofocus></label>
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="dialog-actions"><button class="button primary" type="submit">Projekte laden</button></div>
  </form>`);
}

async function requestWlanPairingCode() {
  const response = await fetch("/wlan-pair", { method: "POST", cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Der Verbindungscode konnte nicht erstellt werden.");
  const { code } = await response.json();
  if (!/^[0-9]{8}$/.test(code)) throw new Error("Der Verbindungscode konnte nicht erstellt werden.");
  return code;
}

async function wlanPairingForm() {
  showDialog("Handy verbinden", '<p id="pairing-code" role="status">Verbindungscode wird erstellt …</p>');
  const status = dialog.querySelector("#pairing-code");
  try {
    const code = await requestWlanPairingCode();
    status.textContent = "Verbindungscode: " + code + " · 10 Minuten gültig";
    status.insertAdjacentHTML("afterend", "<p>Öffne TIVA am Handy im selben WLAN und wähle „Archiv mit Zugangscode öffnen“.</p>");
  } catch {
    status.textContent = "Der Verbindungscode konnte nicht erstellt werden.";
  }
}

function archiveTokenFrom(value) {
  const input = value.trim();
  if (/^(?:[0-9]{8}|[a-f0-9]{48})$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (url.origin !== location.origin) return null;
    return url.pathname.match(/^\/handy-([a-f0-9]{48})$/)?.[1] ??
      url.searchParams.get("archiv") ?? new URLSearchParams(url.hash.slice(1)).get("archiv");
  } catch {
    return null;
  }
}

dialog.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target;
  const values = Object.fromEntries(new FormData(form));
  if (form.id === "wlan-archive-form" && wlanPage) {
    if (nativeApp) {
      const base = pcBaseUrl(values.pc);
      if (!base) return formError("Bitte gib die WLAN-Adresse des PCs ein, z. B. 192.168.1.20.");
      localStorage.setItem(pcAddressKey, base.replace(/^http:\/\/|:4178$/g, ""));
      wlanBase = base;
    }
    const token = archiveTokenFrom(values.access);
    if (!token || !/^(?:[0-9]{8}|[a-f0-9]{48})$/.test(token)) return formError("Bitte gib den achtstelligen Code oder den vollständigen WLAN-Link ein.");
    await loadWlanArchive(token);
    return;
  }
  if (form.id === "archive-types-form" && role === "office") {
    const next = structuredClone(data);
    const entries = next.entries.filter(entry => entry.projectId === form.dataset.id && entry.status === "archived");
    if (!entries.length || entries.some(entry => !values[entry.id]?.trim())) return formError("Bitte gib für jede Position eine Abschottungsart ein.");
    for (const entry of entries) {
      const corrected = values[entry.id].trim();
      if (entry.systemType === corrected) continue;
      entry.originalSystemType ??= entry.systemType;
      entry.systemType = corrected;
    }
    save(next, "Abschottungsarten korrigiert.");
    return;
  }
  if (["archive-form", "archive-standard-form", "lbs-import-form"].includes(form.id) && role === "office") {
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      if (form.id === "archive-form") await importArchive(form, values.archive);
      else if (form.id === "lbs-import-form") await importLbsAttachments(form, values.excel, values.word);
      else await saveArchiveStandard(form, values.standard);
    } finally {
      submit.disabled = false;
    }
    return;
  }
  if (form.id === "project-form" && role === "office") {
    const next = structuredClone(data);
    const current = next.projects.find(project => project.id === form.dataset.id);
    const details = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
    if (!details.name || !details.code || !details.place) return formError("Bitte fülle Projektname, Projektkürzel und Ort aus.");
    if (next.projects.some(project => project.id !== current?.id && project.code.toLowerCase() === details.code.toLowerCase())) {
      return formError("Dieses Projektkürzel ist bereits vergeben.");
    }
    if (current) Object.assign(current, details);
    else next.projects.push({ ...details, id: newId() });
    save(next, current ? "Projekt gespeichert." : "Projekt angelegt.");
  }
  if (form.id === "entry-form" && role === "field") {
    const files = Array.from(form.elements.photos.files);
    if (!values.part.trim()) return formError("Bitte gib einen Raum oder ein Bauteil ein.");
    if (!files.length || files.length > 3) return formError("Bitte wähle ein bis drei Fotos aus.");
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const photos = await Promise.all(files.map(compressPhoto));
      if (!dialog.open || !dialog.contains(form)) return;
      const { projectId, part, width, height, quantity, note } = values;
      const next = structuredClone(data);
      next.entries.unshift({ id: newId(), projectId, part: part.trim(), width: Number(width), height: Number(height), quantity: Number(quantity), note: note.trim(), photos, status: "pending" });
      if (save(next, "Aufmaß mit Fotos ans Büro übermittelt.")) {
        page = "inputs";
        queueFilter = "all";
        activeProject = null;
        render();
      }
    } catch {
      formError("Das Foto konnte nicht gelesen werden. Wähle ein JPG, PNG oder WebP.");
    } finally {
      submit.disabled = false;
    }
  }
  if (form.id === "send-form" && role === "office") {
    const doc = data.documents.find(item => item.id === form.dataset.id && workflowStatus(item) === "released");
    if (doc) updateDocument(doc, "sent", values.recipient.trim());
  }
});

document.addEventListener("click", event => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action, id } = target.dataset;
  if (action === "page") {
    activeProject = null;
    page = id;
    queueFilter = target.dataset.filter || "all";
    render();
    const heading = main.querySelector("h1");
    heading.setAttribute("tabindex", "-1");
    heading.focus();
  }
  if (action === "filter") {
    queueFilter = id;
    render();
    main.querySelector('.queue-filters [aria-pressed="true"]')?.focus();
  }
  if (action === "project") {
    activeProject = id;
    activeTab = "overview";
    render();
  }
  if (action === "tab") {
    activeTab = id;
    render();
    main.querySelector('.tab[aria-current="page"]')?.focus();
  }
  if (action === "project-form" && role === "office") projectForm(id);
  if (action === "archive-import" && role === "office") archiveImportForm();
  if (action === "lbs-import" && role === "office") {
    const project = data.projects.find(item => item.id === id);
    if (project && isOpenProject(project)) lbsImportForm(project);
  }
  if (action === "desktop-archive" && desktopArchiveMissing()) restoreDesktopArchive();
  if (action === "wlan-archive" && wlanPage) wlanArchiveForm();
  if (action === "wlan-pair" && location.hostname === "127.0.0.1") wlanPairingForm();
  if (action === "archive-types" && role === "office") archiveTypesForm(id);
  if (action === "generate-execution-report" && role === "office") {
    generateExecutionReport(data.projects.find(project => project.id === id), target);
  }
  if (action === "execution-report-pdf") {
    const doc = data.documents.find(item => item.id === id && item.pdfReference);
    if (doc && (role === "office" || isReleasedDocumentation(doc))) downloadArchivePdf(doc.pdfReference);
  }
  if (action === "entry-form" && role === "field") {
    if (data.projects.some(project => isOpenProject(project) && (!id || project.id === id))) entryForm(id);
    else announce("Für ein neues Aufmaß ist ein offenes Projekt erforderlich.");
  }
  if (action === "entry" || action === "check") {
    const entry = data.entries.find(item => item.id === id);
    if (entry && action === "entry") entryDetail(entry);
    if (entry && action === "check" && role === "office") checkEntry(entry);
  }
  if (["document", "release", "send-form"].includes(action)) {
    const doc = data.documents.find(item => item.id === id);
    if (!doc) return;
    if (action === "document") documentDetail(doc);
    if (action === "release" && role === "office" && workflowStatus(doc) === "draft") updateDocument(doc, "released");
    if (action === "send-form" && role === "office" && workflowStatus(doc) === "released") sendForm(doc);
  }
  if (action === "close") dialog.close();
  if (["archive-pdf", "archive-standard-pdf", "archive-standard-form"].includes(action)) {
    const archived = data.documents.find(doc => doc.id === id && doc.status === "archived");
    if (!archived) return;
    if (role !== "office" && (!isReleasedDocumentation(archived) || action === "archive-standard-form" ||
        (action === "archive-pdf" && archived.standardReference))) return;
    if (action === "archive-standard-form") archiveStandardForm(archived);
    const reference = action === "archive-pdf" ? archived.reference : action === "archive-standard-pdf" ? archived.standardReference : null;
    if (reference) downloadArchivePdf(reference);
  }
  if (action === "print") window.print();
});

// Handy-App: Die WebView kann keine Downloads. Die PDF wird im App-Cache abgelegt und im
// PDF-Betrachter des Handys geöffnet (iPhone: Vorschau mit Teilen/Sichern, Android: PDF-App).
let nativePlugins;
async function openPdfNative(file, name) {
  // Ohne @capacitor/core-Bundle gibt es kein Capacitor.registerPlugin – die nativen Plugins
  // stellt die App-Brücke direkt unter Capacitor.Plugins bereit.
  const plugin = name => Capacitor.Plugins?.[name] ?? Capacitor.registerPlugin?.(name);
  nativePlugins ??= { Filesystem: plugin("Filesystem"), FileOpener: plugin("FileOpener") };
  if (!nativePlugins.Filesystem || !nativePlugins.FileOpener) {
    nativePlugins = undefined;
    throw Object.assign(new Error("PDF-Plugins fehlen"), { code: "UNIMPLEMENTED" });
  }
  const { Filesystem, FileOpener } = nativePlugins;
  // Nur einfache Zeichen im Dateinamen (Android-FileProvider, iOS-Vorschau).
  const fileName = (String(name || "Dokument").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_").replace(/\.pdf$/i, "") || "Dokument") + ".pdf";
  const path = "pdf/" + fileName;
  try {
    await Filesystem.deleteFile({ path, directory: "CACHE" });
  } catch {
    // Datei gab es noch nicht.
  }
  // Große PDFs stückweise schreiben – ein einziger riesiger Base64-Text kann die App-Brücke überlasten.
  const chunk = 3 * 256 * 1024; // durch 3 teilbar: jedes Stück ergibt gültiges Base64 ohne Auffüllzeichen in der Mitte
  let uri;
  for (let offset = 0; offset < file.size || offset === 0; offset += chunk) {
    const data = await blobToBase64(file.slice(offset, offset + chunk));
    if (offset === 0) ({ uri } = await Filesystem.writeFile({ path, data, directory: "CACHE", recursive: true }));
    else await Filesystem.appendFile({ path, data, directory: "CACHE" });
    if (file.size === 0) break;
  }
  await FileOpener.open({ filePath: uri, contentType: "application/pdf", openWithDefault: true });
}

function pdfErrorMessage(error) {
  const text = String(error?.message ?? error ?? "");
  if (error?.code === "UNIMPLEMENTED" || /not implemented|UNIMPLEMENTED/i.test(text)) {
    return "Diese App-Version kann PDFs noch nicht öffnen. Bitte TIVA am Handy aktualisieren.";
  }
  if (text === "PDF fehlt") return "Die PDF ist auf diesem Gerät nicht gespeichert. Bitte TIVA mit dem PC abgleichen (App neu öffnen).";
  if (/Activity not found/i.test(text)) return "Auf dem Handy ist kein Programm zum Anzeigen von PDFs installiert.";
  return "Die PDF konnte nicht geöffnet werden" + (text ? ": " + text : ".");
}

async function downloadArchivePdf(reference) {
  try {
    const file = reference.fileKey
      ? await archiveFiles("readonly", store => store.get(reference.fileKey))
      : archiveBlob(reference.base64, "application/pdf");
    if (!file) throw new Error("PDF fehlt");
    if (nativeApp) {
      await openPdfNative(file, reference.name);
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = reference.name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    announce(pdfErrorMessage(error));
  }
}

main.addEventListener("input", event => {
  if (event.target.id !== "search") return;
  const query = event.target.value.trim().toLowerCase();
  const cards = main.querySelectorAll("[data-search]");
  cards.forEach(card => { card.hidden = !card.dataset.search.includes(query); });
  document.querySelector("#no-results").hidden = [...cards].some(card => !card.hidden);
});

rolePicker.addEventListener("change", () => {
  role = rolePicker.value;
  queueFilter = "all";
  render();
});

render();
const wlanArchiveToken = archiveTokenFrom(location.href);
if (wlanArchiveToken && /^[a-f0-9]{48}$/.test(wlanArchiveToken)) {
  loadWlanArchive(wlanArchiveToken);
} else if (desktopPage && !data.projects.length) {
  restoreDesktopArchive();
}
// PC: aktuellen Stand und eigene Projekte gleich beim Start fürs Handy bereitstellen.
publishStand();
publishProjects();

// Handy-App: beim Start und beim Zurückkehren in die App automatisch mit dem PC abgleichen.
let lastPcSync = 0;
function syncWithPc() {
  const base = pcBaseUrl(localStorage.getItem(pcAddressKey));
  const token = localStorage.getItem(pcTokenKey);
  if (!nativeApp || !base || !/^[a-f0-9]{48}$/.test(token ?? "") || Date.now() - lastPcSync < 5 * 60 * 1000) return;
  lastPcSync = Date.now();
  wlanBase = base;
  loadWlanArchive(token, { silent: true });
}
syncWithPc();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncWithPc();
});
