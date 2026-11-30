"use strict";

const makeExecutionReport = (() => {
  const width = 595.28;
  const height = 841.89;
  const margin = 59;
  const contentWidth = width - 2 * margin;
  const title = "Brandschutz Ausführungsdokumentation";
  const company = "M. Thurner Brandschutz und Sicherheitstechnik GmbH";
  const bands = ["32", "50", "75", "110", "160"];
  const numberOf = entry => Number(entry.position.slice(3));
  const text = value => String(value ?? "").replace(/\u2300/g, "Ø").replace(/[\u202f\u00a0]/g, " ");
  const available = rows => rows.filter(([, value]) => value);
  const pageRange = (first, last) => first === last ? String(first) : first + " bis " + last;
  const position = number => "AS " + String(number).padStart(3, "0");

  function wrap(value, limit, font, size) {
    const fits = value => font.widthOfTextAtSize(value, size) <= limit;
    return text(value).split(/\r?\n/).flatMap(paragraph => {
      const lines = [];
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const combined = line ? line + " " + word : word;
        if (fits(combined)) {
          line = combined;
          continue;
        }
        if (line) lines.push(line);
        line = "";
        for (const character of word) {
          if (line && !fits(line + character)) {
            lines.push(line);
            line = "";
          }
          line += character;
        }
      }
      return [...lines, line];
    });
  }

  function measurementRows(entries, font, widths) {
    const batches = [];
    const pages = new Map();
    let batch = [];
    let height = 0;
    for (const { entry } of entries) {
      const amounts = new Map(Array.from((entry.band ?? "").matchAll(/DN (\d+): ([\d.,]+) Stk\./g),
        ([, diameter, quantity]) => [diameter, quantity]));
      if (amounts.size !== (entry.band?.match(/DN /g)?.length ?? 0) ||
          [...amounts.keys()].some(diameter => !bands.includes(diameter))) {
        throw new Error("Die Brandschutzband-Angaben bei " + entry.position + " konnten nicht gelesen werden.");
      }
      const values = [numberOf(entry), entry.room, entry.opening.match(/\(([^()]+)\)$/)?.[1] ?? entry.opening,
        entry.quantity, entry.originalMeasure.replace(/ m$/, ""), entry.area.replace(/ m²$/, ""), entry.systemType,
        ...bands.map(diameter => amounts.get(diameter) ?? ""), "", "", "", "", "", ""];
      const lines = Math.max(...values.map((value, index) => wrap(value, widths[index] - 4, font, 8.5).length));
      const rowHeight = Math.max(18, lines * 9.5 + 4);
      if (batch.length === 30 || height + rowHeight > 595) {
        batches.push(batch);
        batch = [];
        height = 0;
      }
      pages.set(numberOf(entry), 5 + batches.length);
      batch.push({ values, rowHeight });
      height += rowHeight;
    }
    if (batch.length) batches.push(batch);
    return { batches, pages };
  }

  return async (project, positions) => {
    if (!globalThis.PDFLib) throw new Error("Der PDF-Generator konnte nicht geladen werden. Lade TIVA neu.");
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.07, 0.07, 0.07);
    const stripe = rgb(0.94, 0.945, 0.95);
    const charcoal = rgb(0.204, 0.227, 0.251);
    const grid = rgb(0.79, 0.79, 0.8);
    const white = rgb(1, 1, 1);
    const accent = rgb(0.753, 0, 0); // Linie unter dem Titel (Word-Vorlage: #C00000)
    const entries = [...positions].sort((left, right) => numberOf(left.entry) - numberOf(right.entry));
    const measurementWidths = [37, 76, 32, 22, 62, 34, 42, ...Array(10).fill(16.5), width - 85 - 470];
    const { batches, pages } = measurementRows(entries, regular, measurementWidths);
    const photoStart = 5 + batches.length;
    const pageCount = photoStart - 1 + Math.ceil(entries.length / 2);
    const pieces = entries.reduce((total, { entry }) => total + entry.quantity, 0);
    const meta = project.metadata ?? {};
    const objectAddress = meta["Objektadresse"] || meta["Objektadresse laut Aufmaß"] || project.place;
    const customer = project.customer ?? "";
    const workType = meta["Gewerk"] || "Baulicher Brandschutz";
    const date = meta["Dokumentationsdatum"] || meta["Aufmaßdatum"];
    const author = meta["Verfasser und Sachbearbeiter"];
    const installer = meta["Monteur laut Aufmaß"];
    const system = meta["System laut Einbaubestätigung"];
    const classification = meta["Klassifizierung laut Einbaubestätigung"];
    const products = meta["Produkte laut Einbaubestätigung"];
    const eta = meta["ETA"];
    const manufacturer = meta["Hersteller"] || (/^ETA-20\/1309\b/.test(eta ?? "") &&
      /^HENSOMASTIK\b/i.test(system ?? "") ? "Rudolf Hensel GmbH" : "");
    const partsByType = new Map();
    for (const { entry } of entries) {
      const [positions, units] = partsByType.get(entry.systemType) ?? [0, 0];
      partsByType.set(entry.systemType, [positions + 1, units + entry.quantity]);
    }
    pdf.setTitle(title + " – " + project.name);
    pdf.setSubject("Aufmaß und Fotodokumentation");

    let page;
    function line(value, x, baseline, { size = 10, font = regular, align = "left", color = ink } = {}) {
      const valueText = text(value);
      if (!valueText) return;
      const textWidth = font.widthOfTextAtSize(valueText, size);
      const left = align === "center" ? x - textWidth / 2 : align === "right" ? x - textWidth : x;
      page.drawText(valueText, { x: left, y: height - baseline, size, font, color });
    }
    function paragraph(value, top, { x = margin, limit = contentWidth, size = 10, font = regular, leading = size + 2 } = {}) {
      const lines = wrap(value, limit, font, size);
      lines.forEach((value, index) => line(value, x, top + size + index * leading, { size, font }));
      return top + lines.length * leading;
    }
    const heading = (value, x = margin) => line(value, x, 75, { size: 16, font: bold });
    const subheading = (value, top) => paragraph(value, top, { size: 11, font: bold });
    function newPage(number, x = margin) {
      page = pdf.addPage([width, height]);
      if (number === 1) return;
      line("THURNER BRANDSCHUTZ  |  " + project.name, x, 24, { size: 8 });
      line(title, x + 4, height - 22, { size: 8 });
      line("Seite " + number + " von " + pageCount, width / 2, height - 22, { size: 8, align: "center" });
    }
    function cell(value, x, top, width, rowHeight, {
      fill = white, size = 9, color = ink, font = regular, center = false, border = grid, padding = 4
    } = {}) {
      page.drawRectangle({ x, y: height - top - rowHeight, width, height: rowHeight, color: fill, borderColor: border, borderWidth: 0.45 });
      const leading = size + 1;
      const lines = wrap(value, width - 2 * padding, font, size);
      const baseline = top + (rowHeight - lines.length * leading) / 2 + size;
      lines.forEach((value, index) => line(value, center ? x + width / 2 : x + padding,
        baseline + index * leading, { size, color, font, align: center ? "center" : "left" }));
    }
    function table(rows, top, widths) {
      for (const [index, row] of rows.entries()) {
        const font = index === 0 ? bold : regular;
        const lines = Math.max(...row.map((value, column) => wrap(value, widths[column] - 8, font, 9).length));
        const rowHeight = Math.max(18.5, lines * 10 + 8);
        if (top + rowHeight > height - 48) throw new Error("Die Dokumentangaben passen nicht auf die Seite der PDF-Vorlage.");
        let x = margin;
        row.forEach((value, column) => {
          cell(value, x, top, widths[column], rowHeight, { font,
            fill: index === 0 ? charcoal : index % 2 ? stripe : white, color: index === 0 ? white : ink });
          x += widths[column];
        });
        top += rowHeight;
      }
      return top;
    }
    function picture(image, top, maxWidth, maxHeight) {
      const size = image.scaleToFit(maxWidth, maxHeight);
      page.drawImage(image, { ...size, x: (width - size.width) / 2, y: height - top - size.height });
    }
    const logoResponse = await fetch("tiva-report-logo.png", { redirect: "error" });
    if (!logoResponse.ok) throw new Error("Das Logo der PDF-Vorlage konnte nicht geladen werden.");
    const logo = await pdf.embedPng(await logoResponse.arrayBuffer());
    const stampResponse = await fetch("tiva-report-stempel.jpg", { redirect: "error" });
    if (!stampResponse.ok) throw new Error("Der Firmenstempel der PDF-Vorlage konnte nicht geladen werden.");
    const stamp = await pdf.embedJpg(await stampResponse.arrayBuffer());

    // Deckblatt nach Word-Vorlage (Ausfuehrungsdokumentation_Vorlage_neu.docx): Titel höher, rote Linie, kleineres Logo.
    newPage(1);
    line(title, margin, 55, { size: 16 });
    page.drawLine({ start: { x: margin, y: height - 65 }, end: { x: width - margin, y: height - 65 },
      color: accent, thickness: 0.75 });
    picture(logo, 85, 92.4, 73.7);
    let end = paragraph(project.name, 183, { size: 10 });
    end = paragraph([project.place, customer && "Kunde: " + customer].filter(Boolean).join("\n"), end + 6, { leading: 18 });
    end = paragraph(workType, end + 14);
    end = table([["Projektangabe", "Wert"], ...available([["Dokumentationsdatum", date], ["Verfasser", author],
      ["Ausführendes Unternehmen", company], ["Dokumentumfang", entries.length + " Fotopositionen · " + pieces + " Stück laut Aufmaß"]])],
    end + 20, [148, contentWidth - 148]);
    paragraph("Ausführungsdokumentation zum baulichen Brandschutz mit Projekt- und Produktangaben, Aufmaß und Fotodokumentation.", end + 28);
    line(company + " · www.mthurner.at", margin, height - 22, { size: 8 });

    newPage(2);
    heading("Projektübersicht");
    end = paragraph("Die Dokumentation erfasst die Abschottungen am Bauvorhaben " + project.name + ".", 88);
    end = table([["Merkmal", "Angabe"], ...available([
      ["Bauvorhaben", project.name], ["Objektadresse", objectAddress], ["Kunde", customer],
      ["Kundenadresse", meta["Kundenadresse"]], ["Gewerk", workType], ["Verfasser und Sachbearbeiter", author],
      ["Monteur laut Aufmaß", installer], ["Datum der Einbaubestätigung", meta["Dokumentationsdatum"]],
      ["Datum der Aufmaßblätter", meta["Aufmaßdatum"]]
    ])], end + 8, [153, contentWidth - 153]);
    end = subheading("Ausführendes Unternehmen", end + 17);
    end = paragraph(company + "\nA-8076 Vasoldsberg, Pirolgasse 14", end + 3);
    end = paragraph("Tel. 0664-3950181 · www.mthurner.at · office@mthurner.at\nFN 195307t · Handelsgericht Graz · ATU 49749107", end + 6);
    end = subheading("Inhaltsübersicht", end + 14);
    table([["Inhalt", "Seite"], ["Systemnachweis und Produktangaben", "3"], ["Einbaubestätigung", "4"],
      ["Aufmaß", pageRange(5, photoStart - 1)],
      ["Fotodokumentation " + entries[0].entry.position + " bis " + entries.at(-1).entry.position, pageRange(photoStart, pageCount)]
    ], end + 5, [contentWidth - 85, 85]);

    newPage(3);
    heading("Systemnachweis und Produktangaben");
    const sourceFields = available([["Produkt", system], ["Klassifizierung laut Original", classification],
      ["Produkte laut Bestätigung", products], ["ETA", eta], ["Hersteller", manufacturer]]);
    end = paragraph(sourceFields.length ? "Angaben aus der vorliegenden Einbaubestätigung zum dokumentierten System."
      : "Die importierten Unterlagen enthalten keine Angaben zum Systemnachweis.", 88);
    if (sourceFields.length) {
      end = subheading("Angaben der Einbaubestätigung", end + 10);
      end = table([["Merkmal", "Angabe"], ...sourceFields], end + 5, [153, contentWidth - 153]);
    }
    end = subheading("Positionstypen im Aufmaß", end + 18);
    end = table([["Typ laut Aufmaß", "Anzahl Positionen", "Stück"],
      ...[...partsByType].sort(([left], [right]) => left.localeCompare(right, "de")).map(([label, counts]) => [label, ...counts])],
    end + 5, [214, 141, contentWidth - 355]);
    end = subheading("Dokumentationsumfang", end + 17);
    paragraph("Das Aufmaß umfasst " + entries.length + " Positionen mit " + pieces + " Stück. Die Fotodokumentation enthält pro Position ein Foto.", end + 4);

    newPage(4);
    heading("Einbaubestätigung");
    end = paragraph([customer, meta["Kundenadresse"]].filter(Boolean).join("\n"), 88);
    end = paragraph([date && "Datum: " + date, author && "Sachbearbeiter: " + author].filter(Boolean).join("\n"), end + 10);
    const confirmation = meta["Einbauhinweis"] || (sourceFields.length
      ? "Die folgenden Angaben stammen aus der vorliegenden Einbaubestätigung."
      : "Ein Einbaunachweis kann aus den importierten Angaben nicht übernommen werden.");
    const materials = products && eta ? "Als verarbeitete Produkte sind " + products + " angegeben. Die Bestätigung nennt " + eta + "." : "";
    end = paragraph([confirmation, materials].filter(Boolean).join(" "), end + 16);
    end = table([["Angabe", "Wert"], ...available([["Produkt", system], ["Klassifizierung", classification], ["ETA", eta],
      ["Bauvorhaben", [project.name, objectAddress].filter(Boolean).join("\n")],
      ["Kunde", [customer, meta["Kundenadresse"]].filter(Boolean).join("\n")]])], end + 11, [128, contentWidth - 128]);
    // Gruß mit Firmenstempel und Unterschrift statt des Firmennamens.
    const greetingEnd = paragraph("Mit freundlichen Grüßen", end + 28, { x: margin + 234, limit: contentWidth - 234 });
    const stampSize = stamp.scaleToFit(143.2, 89.6);
    page.drawImage(stamp, { ...stampSize, x: margin + 248.3, y: height - (greetingEnd + 2.9) - stampSize.height });

    for (const [index, rows] of batches.entries()) {
      const left = 42.5;
      const right = width - left;
      newPage(5 + index, left);
      heading("Aufmaß " + position(rows[0].values[0]) + " bis " + position(rows.at(-1).values[0]), left);
      if (customer) paragraph("Kunde: " + customer, 109, { x: left, limit: 346, size: 9.5 });
      if (installer) line("Monteur: " + installer, right, 119, { align: "right" });
      paragraph("Projekt: " + project.name, 126, { x: left, limit: 373, size: 9.5 });
      if (meta["Aufmaßdatum"]) line("Datum: " + meta["Aufmaßdatum"], right, 136, { align: "right" });
      let x = left;
      let column = 0;
      const head = { fill: stripe, size: 6.55, border: charcoal, center: true, padding: 1 };
      const headers = [["Nr.", []], ["Raum", []], ["Brandabschottung", ["Bez.", "Stk.", "Maße", "Fläche", "Type"]],
        ["Brandschutzband", bands], ["Streckenisolierung", ["20", "40", "80", "100", "200"]], ["Regie", []]];
      for (const [label, children] of headers) {
        const group = measurementWidths.slice(column, column + Math.max(1, children.length));
        const groupWidth = group.reduce((a, b) => a + b, 0);
        cell(label, x, 146, groupWidth, children.length ? 11 : 22, head);
        let subX = x;
        children.forEach((value, idx) => {
          cell(value, subX, 157, group[idx], 11, head);
          subX += group[idx];
        });
        x += groupWidth;
        column += group.length;
      }
      let top = 168;
      for (const { values, rowHeight } of rows) {
        let x = left;
        values.forEach((value, idx) => {
          const cellWidth = measurementWidths[idx];
          cell(value, x, top, cellWidth, rowHeight, { size: 8.5, center: idx !== 1, border: charcoal, padding: 2 });
          x += cellWidth;
        });
        top += rowHeight;
      }
      if (index === batches.length - 1) line("Gesamt: " + entries.length + " Positionen · " + pieces + " Stück.", left, top + 17);
    }

    for (let offset = 0; offset < entries.length; offset += 2) {
      newPage(photoStart + offset / 2);
      if (offset === 0) heading("Fotodokumentation");
      for (const [index, { entry, photo }] of entries.slice(offset, offset + 2).entries()) {
        const top = (offset === 0 ? 92 : 75) + index * 296;
        let end = subheading(entry.position, top);
        const opening = entry.opening.replace(/ \([^()]+\)$/, "");
        end = paragraph([entry.room, opening, entry.quantity + " Stück", "Typ " + entry.systemType].join(" · "), end + 5, { size: 9 });
        end = paragraph("Maße " + entry.originalMeasure + " · Fläche " + entry.area + " · Aufmaß Seite " +
          pages.get(numberOf(entry)), end, { size: 9 });
        if (!photo || end >= top + 280) throw new Error("Die Fotoseite für " + entry.position + " konnte nicht aufgebaut werden.");
        let image;
        try {
          image = await pdf.embedJpg(await photo.arrayBuffer());
        } catch {
          throw new Error("Das Foto für " + entry.position + " konnte nicht in die PDF übernommen werden.");
        }
        picture(image, end + 7, 298, Math.min(224, top + 290 - end));
      }
    }
    return new Blob([await pdf.save()], { type: "application/pdf" });
  };
})();
