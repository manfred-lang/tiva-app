"use strict";

// TIVA WLAN-Dienst. Logik aus dem Prototyp (TIVA-Prototyp/tiva-wlan.cjs) übernommen,
// aber als Modul: start({ webDir, dataDir, wlanAdapter }) – genutzt von der Desktop-App.
// CLI wie bisher:  node server/tiva-wlan.cjs --desktop [Adaptername]
//                  node server/tiva-wlan.cjs <WLAN-IPv4>

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { BlockList } = require("node:net");
const { networkInterfaces } = require("node:os");
const { randomInt, randomBytes, timingSafeEqual } = require("node:crypto");
const { gzipSync } = require("node:zlib");

const port = Number(process.env.TIVA_PORT) || 4178; // TIVA_PORT nur für Tests
const pairingLifetime = 10 * 60 * 1000;
const privateAddresses = new BlockList();
privateAddresses.addSubnet("10.0.0.0", 8);
privateAddresses.addSubnet("172.16.0.0", 12);
privateAddresses.addSubnet("192.168.0.0", 16);
function eligible(address) {
  return address.family === "IPv4" && !address.internal && address.cidr && privateAddresses.check(address.address);
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/tiva.css", ["tiva.css", "text/css; charset=utf-8"]],
  ["/tokens.css", ["tokens.css", "text/css; charset=utf-8"]],
  ["/base.css", ["base.css", "text/css; charset=utf-8"]],
  ["/cotton.svg", ["cotton.svg", "image/svg+xml"]],
  ["/felt.svg", ["felt.svg", "image/svg+xml"]],
  ["/tiva.js", ["tiva.js", "text/javascript; charset=utf-8"]],
  ["/tiva-lbs-import.js", ["tiva-lbs-import.js", "text/javascript; charset=utf-8"]],
  ["/tiva-aufmass-import.js", ["tiva-aufmass-import.js", "text/javascript; charset=utf-8"]],
  ["/tiva-report.js", ["tiva-report.js", "text/javascript; charset=utf-8"]],
  ["/tiva-report-logo.png", ["tiva-report-logo.png", "image/png"]],
  ["/tiva-report-stempel.jpg", ["tiva-report-stempel.jpg", "image/jpeg"]],
  ["/tiva-report-pdf-lib.min.js", ["tiva-report-pdf-lib.min.js", "text/javascript; charset=utf-8"]],
  ["/vendor/sheetjs-0.20.3.min.js", ["vendor/sheetjs-0.20.3.min.js", "text/javascript; charset=utf-8"]],
  ["/vendor/fflate-0.8.3.min.js", ["vendor/fflate-0.8.3.min.js", "text/javascript; charset=utf-8"]],
  ["/tiva-flamme-hell.svg", ["tiva-flamme-hell.svg", "image/svg+xml"]],
  ["/tiva-flamme.png", ["tiva-flamme.png", "image/png"]],
  ["/apple-touch-icon.png", ["apple-touch-icon.png", "image/png"]],
  ["/apple-touch-icon-precomposed.png", ["apple-touch-icon.png", "image/png"]],
  ["/vision-2027.webp", ["vision-2027.webp", "image/webp"]]
]);

/** Legt den lokalen Archivschlüssel an, falls er fehlt (wie in TIVA_LESEN.txt beschrieben). */
function ensureToken(dataDir) {
  const file = path.join(dataDir, ".tiva-wlan-token");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      fs.writeFileSync(file, randomBytes(24).toString("hex"), { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  return file;
}

/**
 * Startet den TIVA-Dienst.
 * desktop = true: 127.0.0.1 (PC) + automatisch die Adresse des WLAN-Adapters (Handy).
 * desktop = false: nur die angegebene WLAN-Adresse `host`, Token aus TIVA_WLAN_ARCHIVE_TOKEN.
 */
function start({ webDir, dataDir, desktop = true, host, wlanAdapter = "WLAN", onWlanChange = () => {} }) {
  const archiveToken = desktop
    ? fs.readFileSync(path.join(dataDir, ".tiva-wlan-token"), "utf8").trim()
    : process.env.TIVA_WLAN_ARCHIVE_TOKEN;
  if (archiveToken && !/^[a-f0-9]{48}$/.test(archiveToken)) {
    throw new Error("Ungültiger Archivcode.");
  }
  const archiveFile = path.join(dataDir, "TIVA-WLAN-Archiv.json");
  const archive = archiveToken && fs.existsSync(archiveFile) ? fs.readFileSync(archiveFile) : null;
  const compressedArchive = archive && gzipSync(archive);
  const expectedToken = Buffer.from("Bearer " + (archiveToken ?? ""));
  // Bearbeitungsstand der Archivprojekte am PC (Prüfung, Freigabe, Versand) – das Handy übernimmt ihn beim Abgleich.
  const standFile = path.join(dataDir, "TIVA-Stand.json");
  let stand = desktop && fs.existsSync(standFile) ? fs.readFileSync(standFile) : null;
  const standLimit = 2_000_000;
  // Eigene Projekte des PCs (nicht im WLAN-Archiv, z. B. LBS St. Peter) samt Fotos und PDFs.
  // projekte/<sig>.json je Projekt, projekte/index.json: { Projektkürzel: sig }.
  const projectDir = path.join(dataDir, "projekte");
  const projectIndexFile = path.join(projectDir, "index.json");
  const projectLimit = 400_000_000;
  let projectIndex = {};
  if (desktop) {
    try {
      projectIndex = JSON.parse(fs.readFileSync(projectIndexFile, "utf8"));
    } catch {
      projectIndex = {};
    }
  }
  function saveProjectIndex() {
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(projectIndexFile, JSON.stringify(projectIndex));
    const used = new Set(Object.values(projectIndex).map(sig => sig + ".json"));
    for (const file of fs.readdirSync(projectDir)) {
      if (file !== "index.json" && !used.has(file)) fs.rmSync(path.join(projectDir, file), { force: true });
    }
  }
  function readBody(request, response, limit, done) {
    const chunks = [];
    let size = 0;
    request.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        if (!response.headersSent) response.writeHead(413, { "Cache-Control": "no-store" }).end();
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > limit) return;
      let parsed = null;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        parsed = null;
      }
      done(parsed, Buffer.concat(chunks));
    });
  }
  let pairing;
  const servers = new Set();

  // Ergebnis: false | "token" (dauerhafter Schlüssel) | "pairing" (8-stelliger Code)
  function authorizeArchive(header) {
    const supplied = Buffer.from(header ?? "");
    if (supplied.length === expectedToken.length && timingSafeEqual(supplied, expectedToken)) return "token";
    if (!/^Pairing [0-9]{8}$/.test(header ?? "") || !pairing || pairing.expires <= Date.now() || !pairing.attempts) {
      return false;
    }
    if (!timingSafeEqual(supplied, pairing.header)) {
      pairing.attempts--;
      return false;
    }
    return "pairing";
  }
  const diagnostics = process.env.TIVA_WLAN_DIAGNOSTICS === "1";
  function logDiagnostic(message) {
    const record = `${new Date().toISOString()} ${message}\n`;
    if (!desktop) {
      process.stdout.write(record);
      return;
    }
    fs.appendFile(path.join(dataDir, ".tiva-wlan-active.log"), record, error => {
      if (error) process.stderr.write(`TIVA Diagnose: ${error.code}\n`);
    });
  }

  function listen(address, prefixLength) {
    const subnet = new BlockList();
    subnet.addSubnet(address, prefixLength);
    const server = http.createServer((request, response) => {
      const rawRoute = request.url.split("?")[0];
      const archiveLink = /^\/handy-[a-f0-9]{48}$/.test(rawRoute);
      const route = archiveLink ? "/" : rawRoute;
      if (diagnostics && request.socket.remoteAddress !== address) {
        const resource = ({ "/": "start", "/index.html": "start", "/tiva.js": "script", "/wlan-archiv.json": "archive", "/wlan-test": "test" })[route];
        if (resource) {
          const log = result => logDiagnostic(`${resource} ${result}`);
          if (resource === "start") log("request " + (archiveLink || request.url.includes("?archiv=") ? "with-link" : "without-link"));
          response.on("finish", () => log(`response ${response.statusCode}`));
          response.on("close", () => { if (!response.writableFinished) log("transfer interrupted"); });
        }
      }
      if (!subnet.check(request.socket.remoteAddress)) {
        response.writeHead(403).end();
        return;
      }
      if (route === "/wlan-pair") {
        const pcHost = `127.0.0.1:${port}`;
        if (!archive || address !== "127.0.0.1" || request.headers.host !== pcHost ||
            request.method !== "POST" || request.headers.origin !== `http://${pcHost}`) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        const code = String(randomInt(10000000, 100000000));
        pairing = { header: Buffer.from("Pairing " + code), expires: Date.now() + pairingLifetime, attempts: 10 };
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        }).end(JSON.stringify({ code }));
        return;
      }
      if (route === "/wlan-stand") {
        // Nur die Desktop-App am PC selbst darf ihren Stand ablegen.
        const pcHost = `127.0.0.1:${port}`;
        if (!desktop || address !== "127.0.0.1" || request.headers.host !== pcHost ||
            request.method !== "POST" || request.headers.origin !== `http://${pcHost}`) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        const chunks = [];
        let size = 0;
        request.on("data", chunk => {
          size += chunk.length;
          if (size > standLimit) {
            response.writeHead(413, { "Cache-Control": "no-store" }).end();
            request.destroy();
            return;
          }
          chunks.push(chunk);
        });
        request.on("end", () => {
          if (size > standLimit) return;
          let parsed;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            parsed = null;
          }
          if (parsed?.format !== "tiva-stand-v1" || !Array.isArray(parsed.projects)) {
            response.writeHead(400, { "Cache-Control": "no-store" }).end();
            return;
          }
          stand = Buffer.from(JSON.stringify(parsed));
          fs.writeFile(standFile, stand, error => {
            if (error) process.stderr.write(`TIVA Stand: ${error.code}\n`);
          });
          response.writeHead(204, { "Cache-Control": "no-store" }).end();
        });
        return;
      }
      const fromPcApp = desktop && address === "127.0.0.1" && request.headers.host === `127.0.0.1:${port}`;
      if (route === "/wlan-projekt" || route === "/wlan-projekte-liste") {
        // Nur die Desktop-App am PC selbst legt Projekte ab.
        if (!fromPcApp || request.method !== "POST" || request.headers.origin !== `http://127.0.0.1:${port}`) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        if (route === "/wlan-projekte-liste") {
          readBody(request, response, 1_000_000, parsed => {
            if (!Array.isArray(parsed?.codes) || !parsed.codes.every(code => typeof code === "string")) {
              response.writeHead(400, { "Cache-Control": "no-store" }).end();
              return;
            }
            const keep = new Set(parsed.codes.map(code => code.toLowerCase()));
            for (const code of Object.keys(projectIndex)) if (!keep.has(code.toLowerCase())) delete projectIndex[code];
            saveProjectIndex();
            response.writeHead(204, { "Cache-Control": "no-store" }).end();
          });
          return;
        }
        const sig = new URL(request.url, "http://local").searchParams.get("sig") ?? "";
        readBody(request, response, projectLimit, (parsed, raw) => {
          const code = parsed?.project?.code;
          if (!/^[a-f0-9]{40}$/.test(sig) || parsed?.format !== "tiva-projekt-v1" || typeof code !== "string" || !code.trim()) {
            response.writeHead(400, { "Cache-Control": "no-store" }).end();
            return;
          }
          fs.mkdirSync(projectDir, { recursive: true });
          fs.writeFileSync(path.join(projectDir, sig + ".json"), raw);
          for (const known of Object.keys(projectIndex)) if (known.toLowerCase() === code.toLowerCase()) delete projectIndex[known];
          projectIndex[code] = sig;
          saveProjectIndex();
          response.writeHead(204, { "Cache-Control": "no-store" }).end();
        });
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" }).end();
        return;
      }
      if (route === "/wlan-projekte.json" || /^\/wlan-projekt\/[a-f0-9]{40}\.json$/.test(route)) {
        const index = route === "/wlan-projekte.json";
        // Die Liste darf auch die Desktop-App selbst lesen (sie vergleicht damit, was schon abgelegt ist).
        const authorized = (index && fromPcApp) || (archive && request.headers.host === `${address}:${port}` &&
          authorizeArchive(request.headers.authorization));
        const file = index ? null : path.join(projectDir, route.slice("/wlan-projekt/".length));
        if (!authorized || (!index && (!Object.values(projectIndex).includes(path.basename(file, ".json")) || !fs.existsSync(file)))) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
        if (index) {
          response.writeHead(200, headers).end(request.method === "HEAD" ? undefined : JSON.stringify({ format: "tiva-projekte-v1", projects: projectIndex }));
          return;
        }
        response.writeHead(200, { ...headers, "Content-Length": fs.statSync(file).size });
        if (request.method === "HEAD") {
          response.end();
          return;
        }
        fs.createReadStream(file).on("error", () => response.destroy()).pipe(response);
        return;
      }
      if (route === "/wlan-test") {
        response.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }).end(request.method === "HEAD" ? undefined : "TIVA erreichbar. Das Handy hat den PC im WLAN erreicht.");
        return;
      }
      if (route === "/wlan-archiv.json") {
        const authorized = archive && request.headers.host === `${address}:${port}` &&
          authorizeArchive(request.headers.authorization);
        if (!authorized) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        const acceptsGzip = /\bgzip\b/.test(request.headers["accept-encoding"] ?? "");
        const payload = acceptsGzip ? compressedArchive : archive;
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": payload.length,
          "Vary": "Accept-Encoding",
          ...(acceptsGzip ? { "Content-Encoding": "gzip" } : {}),
          // Nach einem gültigen Verbindungscode bekommt das Handy den dauerhaften Archivschlüssel
          // (gleichwertig zum bisherigen Handy-Link), damit die App beim Start selbst abgleichen kann.
          ...(authorized === "pairing" ? { "X-TIVA-Archive-Token": archiveToken } : {}),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }).end(request.method === "HEAD" ? undefined : payload);
        return;
      }
      if (route === "/wlan-stand.json") {
        const authorized = archive && request.headers.host === `${address}:${port}` &&
          authorizeArchive(request.headers.authorization);
        if (!authorized) {
          response.writeHead(404, { "Cache-Control": "no-store" }).end();
          return;
        }
        if (!stand) {
          response.writeHead(204, { "Cache-Control": "no-store" }).end();
          return;
        }
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": stand.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }).end(request.method === "HEAD" ? undefined : stand);
        return;
      }
      const asset = assets.get(route);
      if (!asset) {
        response.writeHead(404).end();
        return;
      }
      const [file, type] = asset;
      response.setHeader("Content-Type", type);
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      const stream = fs.createReadStream(path.join(webDir, file));
      stream.on("error", () => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
      stream.pipe(response);
    });

    if (diagnostics) {
      server.on("clientError", (error, socket) => {
        if (socket.remoteAddress && socket.remoteAddress !== address) {
          const protocol = error.rawPacket?.[0] === 0x16 ? "HTTPS on HTTP port" : "invalid HTTP";
          logDiagnostic(protocol);
        }
        socket.destroy();
      });
    }
    servers.add(server);
    server.on("close", () => servers.delete(server));
    return server.listen(port, address, () => process.stdout.write(`http://${address}:${port}/\n`));
  }

  let timer;
  let wlan;
  let local;
  const ready = new Promise((resolve, reject) => {
    if (!desktop) {
      const network = Object.values(networkInterfaces()).flat().find(address => address.address === host && eligible(address));
      if (!network) throw new Error("Bitte die private IPv4-Adresse des WLAN-Adapters angeben.");
      local = listen(host, Number(network.cidr.split("/")[1]));
    } else {
      local = listen("127.0.0.1", 32);
    }
    local.once("listening", resolve);
    local.once("error", reject);
  });

  if (desktop) {
    const refreshWlan = () => {
      const network = (networkInterfaces()[wlanAdapter] ?? []).find(eligible);
      if (network?.cidr === wlan?.cidr) return;
      wlan?.server.close();
      wlan = undefined;
      if (!network) {
        onWlanChange(null);
        return;
      }
      const server = listen(network.address, Number(network.cidr.split("/")[1]));
      wlan = { cidr: network.cidr, address: network.address, server };
      server.on("listening", () => onWlanChange(`http://${network.address}:${port}/`));
      server.on("error", error => {
        if (wlan?.server === server) wlan = undefined;
        onWlanChange(null);
        process.stderr.write(`TIVA WLAN: ${error.code}\n`);
      });
    };
    refreshWlan();
    timer = setInterval(refreshWlan, 10000);
  }

  return {
    ready,
    hasArchive: Boolean(archive),
    wlanAddress: () => (wlan ? `http://${wlan.address}:${port}/` : null),
    close() {
      clearInterval(timer);
      for (const server of servers) server.close();
    }
  };
}

/** Liste der WLAN-fähigen Adapter (Name + private IPv4) für die Auswahl in der Desktop-App. */
function adapters() {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter(eligible).map(address => ({ name, address: address.address })));
}

module.exports = { start, ensureToken, adapters, port };

if (require.main === module) {
  const host = process.argv[2];
  const desktop = host === "--desktop";
  const dataDir = process.env.TIVA_DATA_DIR ?? path.join(__dirname, "..", "..", "TIVA_Gesamtpaket", "output");
  if (desktop) ensureToken(dataDir);
  start({
    webDir: process.env.TIVA_WEB_DIR ?? path.join(__dirname, "..", "web"), // TIVA_WEB_DIR nur für Tests
    dataDir,
    desktop,
    host,
    wlanAdapter: process.argv[3] ?? "WLAN"
  }).ready.catch(error => {
    process.stderr.write(`TIVA: ${error.message}\n`);
    process.exit(1);
  });
}
