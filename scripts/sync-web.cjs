"use strict";

// Kopiert die gemeinsame Web-App (web/) in das jeweilige Plattform-Projekt.
//   node scripts/sync-web.cjs desktop  → desktop/build-src/{web,server}
//   node scripts/sync-web.cjs mobile   → mobile/www

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const target = process.argv[2];

function copy(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

if (target === "desktop") {
  const out = path.join(root, "desktop", "build-src");
  copy(path.join(root, "web"), path.join(out, "web"));
  copy(path.join(root, "server"), path.join(out, "server"));
  fs.mkdirSync(path.join(root, "desktop", "build"), { recursive: true });
  fs.copyFileSync(path.join(root, "assets", "icon.png"), path.join(root, "desktop", "build", "icon.png"));
} else if (target === "mobile") {
  copy(path.join(root, "web"), path.join(root, "mobile", "www"));
} else {
  console.error("Bitte 'desktop' oder 'mobile' angeben.");
  process.exit(1);
}
console.log(`Web-App nach ${target} synchronisiert.`);
