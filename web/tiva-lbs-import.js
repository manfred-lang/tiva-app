"use strict";

const readLbsAttachments = (() => {
  const wordNs = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const drawingNs = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const officeRels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRels = "http://schemas.openxmlformats.org/package/2006/relationships";
  const documentPath = "word/document.xml";
  const relationshipsPath = "word/_rels/document.xml.rels";
  const positionLabel = number => "AS " + String(number).padStart(3, "0");
  const openingTypes = new Map([["WD", "Wanddurchbruch (WD)"], ["DD", "Deckendurchbruch (DD)"]]);

  function positionNumber(value, prefixRequired = false) {
    const match = String(value ?? "").trim().match(prefixRequired ? /^AS\s*(\d{1,3})$/i : /^(?:AS\s*)?(\d{1,3})$/i);
    return match ? Number(match[1]) || null : null;
  }

  function listPositions(numbers) {
    return numbers.slice(0, 8).map(positionLabel).join(", ") + (numbers.length > 8 ? " …" : "");
  }

  function readMeasurements(bytes) {
    let sheet;
    try {
      sheet = XLSX.read(bytes, { type: "array", sheets: "EI 90" }).Sheets["EI 90"];
    } catch {
      throw new Error("Die Excel-Datei konnte nicht gelesen werden.");
    }
    if (!sheet?.["!ref"]) throw new Error("In Excel fehlt das Aufmaßblatt „EI 90“.");
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    if (range.e.r > 10_000 || range.e.c > 255) throw new Error("Das Excel-Aufmaßblatt ist zu groß.");
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, range: 0, raw: true, defval: "" });
    if (rows[5]?.[0] !== "Nr." || rows[5]?.[1] !== "Raum" || rows[5]?.[3] !== "Brandabschottung" ||
        rows[6]?.[4] !== "Stk." || rows[6]?.[5] !== "Maße" || rows[6]?.[6] !== "Fläche" || rows[6]?.[7] !== "Type") {
      throw new Error("Die Spalten im Blatt „EI 90“ entsprechen nicht der Aufmaßvorlage von LBS St. Peter.");
    }
    const measurements = new Map();
    for (const row of rows.slice(7)) {
      const number = positionNumber(row[0]);
      if (number === null) continue;
      const position = positionLabel(number);
      if (measurements.has(number)) throw new Error("Doppelte Excel-Position " + position + ".");
      const room = String(row[1] ?? "").trim();
      const opening = openingTypes.get(String(row[3] ?? "").trim());
      const quantity = row[4];
      const measure = String(row[5] ?? "").trim();
      const area = row[6];
      const systemType = String(row[7] ?? "").trim();
      if (!room || !opening || !Number.isSafeInteger(quantity) || quantity < 1 || !measure ||
          !Number.isFinite(area) || area < 0 || !systemType) {
        throw new Error("Unvollständiges oder ungültiges Aufmaß bei " + position + ".");
      }
      if (row.slice(13).some(value => value !== "" && value !== 0)) {
        throw new Error(position + " enthält Angaben in zusätzlichen Aufmaßspalten.");
      }
      const bands = [];
      for (let column = 8; column <= 12; column++) {
        const quantity = row[column];
        if (quantity === "" || quantity === 0) continue;
        const size = Number(rows[6]?.[column]);
        if (!(size > 0) || !Number.isFinite(quantity) || quantity < 0) {
          throw new Error("Ungültige Angaben zum Brandschutzband bei " + position + ".");
        }
        bands.push("DN " + size + ": " + quantity + " Stk.");
      }
      measurements.set(number, { position, room, opening, quantity, originalMeasure: measure + " m",
        area: String(area).replace(".", ",") + " m²", systemType, band: bands.join(" · ") });
    }
    if (!measurements.size) throw new Error("Im Blatt „EI 90“ wurden keine Aufmaßpositionen gefunden.");
    return measurements;
  }

  function readXml(bytes) {
    if (!bytes) throw new Error("Die Word-Datei enthält keine vollständige Fotodokumentation.");
    const source = new TextDecoder().decode(bytes);
    if (/<!DOCTYPE/i.test(source)) throw new Error("Die Word-Datei enthält eine ungültige XML-Struktur.");
    const xml = new DOMParser().parseFromString(source, "application/xml");
    if (xml.getElementsByTagName("parsererror").length) throw new Error("Die Word-Struktur konnte nicht gelesen werden.");
    return xml;
  }

  function readPhotos(bytes) {
    let extractedSize = 0;
    let files;
    try {
      files = fflate.unzipSync(bytes, { filter({ name, originalSize }) {
        if (name !== documentPath && name !== relationshipsPath && !name.startsWith("word/media/")) return false;
        extractedSize += originalSize;
        if (originalSize > 20_000_000 || extractedSize > 100_000_000) throw new Error("Ungültige Dateigröße");
        return true;
      } });
    } catch {
      throw new Error("Die Word-Datei ist beschädigt oder zu groß.");
    }
    const xml = readXml(files[documentPath]);
    const relationships = readXml(files[relationshipsPath]);
    const imagePaths = new Map();
    for (const relationship of relationships.getElementsByTagNameNS(packageRels, "Relationship")) {
      if (relationship.getAttribute("Type") !== officeRels + "/image" ||
          relationship.getAttribute("TargetMode") === "External") continue;
      const target = relationship.getAttribute("Target");
      if (!target) continue;
      const url = new URL(target, "https://local.invalid/" + documentPath);
      if (url.origin === "https://local.invalid" && url.pathname.startsWith("/word/media/")) {
        imagePaths.set(relationship.getAttribute("Id"), decodeURIComponent(url.pathname.slice(1)));
      }
    }
    const photos = new Map();
    const body = xml.getElementsByTagNameNS(wordNs, "body")[0];
    if (!body) throw new Error("Die Word-Datei enthält keine Fototabelle.");
    for (const table of body.children) {
      if (table.namespaceURI !== wordNs || table.localName !== "tbl") continue;
      for (const cell of table.getElementsByTagNameNS(wordNs, "tc")) {
        const label = Array.from(cell.getElementsByTagNameNS(wordNs, "t"), node => node.textContent).join("");
        const number = positionNumber(label, true);
        if (number === null) continue;
        const position = positionLabel(number);
        if (photos.has(number)) throw new Error("Doppelte Word-Position " + position + ".");
        const pictures = cell.getElementsByTagNameNS(drawingNs, "blip");
        if (pictures.length !== 1) throw new Error(position + " muss genau ein eingebettetes Foto enthalten.");
        const imagePath = imagePaths.get(pictures[0].getAttributeNS(officeRels, "embed"));
        const image = imagePath && files[imagePath];
        if (!image || image.length < 3 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
          throw new Error("Bei " + position + " konnte kein eingebettetes JPEG gelesen werden.");
        }
        photos.set(number, new Blob([image], { type: "image/jpeg" }));
      }
    }
    if (!photos.size) throw new Error("Im Word-Dokument wurden keine beschrifteten Fotopositionen gefunden.");
    return photos;
  }

  return async (excel, word) => {
    if (!/\.(xls|xlsx)$/i.test(excel?.name ?? "") || !/\.docx$/i.test(word?.name ?? "")) {
      throw new Error("Wähle ein Excel-Aufmaß (.xls oder .xlsx) und die Word-Fotodokumentation (.docx).");
    }
    if (!excel.size || !word.size || excel.size > 10_000_000 || word.size > 30_000_000) {
      throw new Error("Die Dateien müssen lesbar sein. Excel darf höchstens 10 MB, Word höchstens 30 MB groß sein.");
    }
    if (!globalThis.XLSX || !globalThis.fflate) throw new Error("Der Dateiimport konnte nicht geladen werden. Lade TIVA neu.");
    const [excelBytes, wordBytes] = await Promise.all([excel.arrayBuffer(), word.arrayBuffer()]);
    const measurements = readMeasurements(new Uint8Array(excelBytes));
    const photos = readPhotos(new Uint8Array(wordBytes));
    const missing = [...measurements.keys()].filter(number => !photos.has(number));
    const extra = [...photos.keys()].filter(number => !measurements.has(number));
    if (missing.length || extra.length) {
      const issues = [];
      if (missing.length) issues.push("Ohne Foto: " + listPositions(missing));
      if (extra.length) issues.push("Foto ohne Excel-Position: " + listPositions(extra));
      throw new Error(issues.join(". ") + ".");
    }
    return [...measurements].sort(([left], [right]) => left - right)
      .map(([number, entry]) => ({ entry, photo: photos.get(number) }));
  };
})();
