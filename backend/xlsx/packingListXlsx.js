// Excel version of the Packing List — same content as pdf/packingList.js's
// renderPackingList(), laid out as a single-sheet workbook instead of a
// printed page. Takes the exact same `params` shape as the PDF template, so
// both are built from the same data the /api/packing-lists/:id/pdf route in
// server.js already assembles.
const ExcelJS = require("exceljs");
const LOGO = require("../pdf/logo");
const LOGO_NINGBO = require("../pdf/logoNingbo");
const { fmtDateLong, fmtNumber } = require("../pdf/helpers");
const { htmlToExcelRuns } = require("./richText");

const NAVY_ARGB = "FF0D1627";
// Second, lighter-palette theme for documents issued under the Ningbo
// entity — same #58595B accent as the PDF version (pdf/layout.js), sampled
// from the client's own uploaded Alliance wordmark (pdf/logoNingbo.js).
const GRAY_ARGB = "FF58595B";
const THIN_SEP = { style: "thin", color: { argb: "FFCCCCCC" } };
const LABEL_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF2F7" } };

// Which theme (accent ARGB + logo) this workbook should use — same
// acq.code-driven rule as pdf/layout.js's themeFor(). logoWidth/logoHeight
// keep each logo's own real aspect ratio at the same ~150px placement
// width — the Ningbo wordmark (1600x378, ~4.23:1) is noticeably flatter
// than the HKAG one (~900x297, ~3.03:1), so a single fixed height for both
// would stretch one of them.
function themeForXlsx(acq) {
  return acq && acq.code === "NINGBO"
    ? { accentArgb: GRAY_ARGB, logo: LOGO_NINGBO, logoWidth: 150, logoHeight: 35 }
    : { accentArgb: NAVY_ARGB, logo: LOGO, logoWidth: 150, logoHeight: 50 };
}

// Widest item table (Textile/DTF Film — 10 columns) sets the sheet width.
const NUM_COLS = 10;

function isTextileItem(item) {
  if (typeof item.isTextile === "boolean") return item.isTextile;
  const category = item.category || "";
  if (category === "Textile" || category === "DTF Film") return true;
  if (category) return false;
  return !!(item.totalLength && parseFloat(item.totalLength) > 0);
}

const sumOf = (arr, key) => arr.reduce((s, i) => s + (parseFloat(i[key]) || 0), 0);
const packageLabel = arr => (arr.length && arr.every(isTextileItem)) ? "Roll" : "Packages";

// Package count with its package type next to it ("44 Pallet", or
// "40 Pallet + 4 Boxes / Cartons - Small" when a slice mixes types) — for the
// SUBTOTAL / TOTAL / GRAND TOTAL rows, matching what each item row already
// shows. Falls back to the bare number whenever a type can't be stated
// honestly: any Textile/DTF item in the slice (rolls have no package type)
// or any item with no type registered.
function packagesText(arr, total) {
  const n = fmtNumber(total != null ? total : sumOf(arr, "roll"), 0);
  const rows = arr.filter(i => (parseFloat(i.roll) || 0) > 0);
  if (!rows.length || rows.some(i => isTextileItem(i) || !i.packageType)) return n;
  const byType = new Map();
  rows.forEach(i => byType.set(i.packageType, (byType.get(i.packageType) || 0) + (parseFloat(i.roll) || 0)));
  if (byType.size === 1) return `${n} ${[...byType.keys()][0]}`;
  return [...byType].map(([type, qty]) => `${fmtNumber(qty, 0)} ${type}`).join(" + ");
}


// See pdf/packingList.js — containers shipped on pallets.
const palletCount = c => (c && c.pallets_enabled && parseFloat(c.pallets) > 0) ? parseFloat(c.pallets) : 0;
const palletsText = n => `${fmtNumber(n, 0)} Pallet${n > 1 ? "s" : ""}`;
function grandPalletTotal(items, containers) {
  if (!Array.isArray(containers) || !containers.length) return 0;
  let sum = 0, any = false;
  for (const c of containers) {
    const has = items.some(i => (i.container_seq || 1) === c.seq && (parseFloat(i.roll) || 0) > 0);
    if (!has) continue;
    const n = palletCount(c);
    if (!n) return 0;
    sum += n; any = true;
  }
  return any ? sum : 0;
}

function buildPackingListWorkbook(params) {
  const {
    number, date, wayOfShipment, countryOfOrigin, portOfOrigin, portOfDestination,
    incoterm, acq, manufacturer, items, totals, importer, consignee, notifyParty, containers,
  } = params;

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Packing List", { views: [{ showGridLines: false }] });
  sheet.columns = Array.from({ length: NUM_COLS }, (_, i) => ({ key: `c${i}`, width: i === 1 ? 26 : 12 }));

  // Navy/HKAG vs. gray/Ningbo — same acq.code rule as the PDF version.
  const theme = themeForXlsx(acq);
  const HEADER_RULE = { style: "medium", color: { argb: theme.accentArgb } };
  const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: theme.accentArgb } };

  // ── Letterhead ───────────────────────────────────────────────────────
  sheet.mergeCells(1, 1, 1, NUM_COLS);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = "PACKING LIST";
  titleCell.font = { bold: true, size: 15, color: { argb: theme.accentArgb } };
  titleCell.alignment = { vertical: "middle", horizontal: "right" };
  sheet.getRow(1).height = 46;
  for (let c = 1; c <= NUM_COLS; c++) sheet.getCell(1, c).border = { bottom: HEADER_RULE };
  const imageId = workbook.addImage({ base64: theme.logo, extension: "png" });
  // Same size bump as the Proforma/Commercial Invoice workbook — see
  // salesInvoiceXlsx.js for the reasoning (client felt the original 88x29
  // read too small next to the title).
  sheet.addImage(imageId, { tl: { col: 0.15, row: 0.1 }, ext: { width: theme.logoWidth, height: theme.logoHeight } });

  sheet.getRow(2).height = 6;

  const half = Math.floor(NUM_COLS / 2);
  const metaRow = sheet.addRow([`Number: ${number || "—"}`, "", "", "", `Date: ${fmtDateLong(date)}`]);
  sheet.mergeCells(metaRow.number, 1, metaRow.number, half);
  sheet.mergeCells(metaRow.number, half + 1, metaRow.number, NUM_COLS);
  metaRow.font = { bold: true };

  const addMetaLine = (leftLabel, leftValue, rightLabel, rightValue) => {
    const row = sheet.addRow([`${leftLabel}: ${leftValue}`, "", "", "", `${rightLabel}: ${rightValue}`]);
    sheet.mergeCells(row.number, 1, row.number, half);
    sheet.mergeCells(row.number, half + 1, row.number, NUM_COLS);
    row.eachCell(c => { c.alignment = { wrapText: true, vertical: "middle" }; });
    return row;
  };
  // Same Port-vs-Airport label switch as the PDF (pdf/packingList.js).
  const isAir = wayOfShipment === "By Air";
  const originLabel = isAir ? "Airport Of Origin" : "Port Of Origin";
  const destinationLabel = isAir ? "Airport Of Destination" : "Port Of Destination";

  addMetaLine("Way Of Shipment", wayOfShipment || "By Sea", "Country Of Origin", countryOfOrigin || "China");
  addMetaLine(originLabel, portOfOrigin || "—", "Incoterm", incoterm || "—");
  addMetaLine(destinationLabel, portOfDestination || "—", "Manufacturer", manufacturer?.name || "—");
  const mfgAddrRow = sheet.addRow([`Manufacturer Address: ${manufacturer?.address || "—"}${manufacturer?.tel ? ` | Tel.: ${manufacturer.tel}` : ""}`]);
  sheet.mergeCells(mfgAddrRow.number, 1, mfgAddrRow.number, NUM_COLS);

  const originRow = sheet.addRow([`Country of origin and provenance: ${countryOfOrigin || "China"}.`, "", "", "", `Country of acquisition: ${acq.countryOfAcquisition}.`]);
  sheet.mergeCells(originRow.number, 1, originRow.number, half);
  sheet.mergeCells(originRow.number, half + 1, originRow.number, NUM_COLS);
  originRow.font = { italic: true, color: { argb: "FF444444" } };

  sheet.addRow([]);

  const addTableHeader = headers => {
    const row = sheet.addRow(headers);
    row.eachCell(c => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = HEADER_FILL;
      c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      c.border = { top: THIN_SEP, bottom: THIN_SEP, left: THIN_SEP, right: THIN_SEP };
    });
    return row;
  };
  const addTableDataRow = values => {
    const row = sheet.addRow(values);
    row.eachCell(c => { c.border = { bottom: THIN_SEP }; c.alignment = { vertical: "middle", wrapText: true }; });
    return row;
  };
  const addTotalsRow = (label, cells) => {
    const row = sheet.addRow([label, ...cells]);
    row.font = { bold: true };
    row.eachCell(c => { c.fill = LABEL_FILL; c.border = { top: THIN_SEP, bottom: THIN_SEP }; });
    return row;
  };
  // item.descriptionIsHtml (set by buildPackingListDraft on the frontend,
  // same convention as normalizeSalesItem's descriptionIsHtml server-side)
  // means the Description came from the RichTextEditor toolbar — rendered
  // as ExcelJS rich-text runs (see htmlToExcelRuns) so bold/italic/underline
  // survive into the cell instead of printing literal tags.
  const itemDescription = item => {
    const extra = [...(item.bullets || []), item.ncm ? `NCM: ${item.ncm}` : ""].filter(Boolean);
    if (item.descriptionIsHtml && item.descriptionText) {
      const runs = htmlToExcelRuns(item.descriptionText, {});
      if (extra.length) runs.push({ font: {}, text: "\n" + extra.join("\n") });
      return { richText: runs };
    }
    return [item.description, item.descriptionText, ...extra].filter(Boolean).join("\n");
  };
  const itemColor = item => item.clientColorCode ? `${item.color || "—"} (${item.clientColorCode})` : (item.color || "—");

  // Renders the (up to) two category tables for one group of items — same
  // split as the PDF: Textile/DTF Film (Total Length) vs everything else
  // (Quantity + Packages), further split per category when more than one
  // non-textile category is mixed in.
  function writeItemSections(sectionItems) {
    const textileItems = sectionItems.filter(isTextileItem);
    const otherItems = sectionItems.filter(i => !isTextileItem(i));
    const otherGroups = [];
    otherItems.forEach(item => {
      const key = item.category || "Other";
      let group = otherGroups.find(g => g.key === key);
      if (!group) { group = { key, items: [] }; otherGroups.push(group); }
      group.items.push(item);
    });

    if (textileItems.length > 0) {
      addTableHeader(["Product", "Description", "Color", "Width", "Weight", "Total Length", "Roll", "Gross Weight (kg)", "Net Weight (kg)", "CBM"]);
      textileItems.forEach(item => {
        addTableDataRow([
          item.description, itemDescription(item), itemColor(item), item.width || "—", item.weightSpec || "—",
          fmtNumber(item.totalLength, 2), fmtNumber(item.roll, 0), fmtNumber(item.grossWeight, 3), fmtNumber(item.netWeight, 3), fmtNumber(item.cbm, 2),
        ]);
      });
      addTotalsRow("SUBTOTAL:", ["", "", "", "", fmtNumber(sumOf(textileItems, "totalLength"), 2), fmtNumber(sumOf(textileItems, "roll"), 0), fmtNumber(sumOf(textileItems, "grossWeight"), 3), fmtNumber(sumOf(textileItems, "netWeight"), 3), fmtNumber(sumOf(textileItems, "cbm"), 2)]);
      sheet.addRow([]);
    }
    otherGroups.forEach(group => {
      addTableHeader(["Product", "Description", "Color", "Unit", "Quantity", "Packages", "Gross Weight (kg)", "Net Weight (kg)", "CBM"]);
      group.items.forEach(item => {
        addTableDataRow([
          item.description, itemDescription(item), itemColor(item), item.priceUnitLabel || item.width || "—",
          item.quantityLabel || (item.quantity != null ? `${item.shippedQty != null && item.shippedQty !== "" ? item.shippedQty : item.quantity} ${item.unit || ""}`.trim() : "—"),
          `${fmtNumber(item.roll, 0)}${item.packageType ? ` ${item.packageType}` : ""}`, fmtNumber(item.grossWeight, 3), fmtNumber(item.netWeight, 3), fmtNumber(item.cbm, 2),
        ]);
      });
      addTotalsRow("SUBTOTAL:", ["", "", "", "", packagesText(group.items), fmtNumber(sumOf(group.items, "grossWeight"), 3), fmtNumber(sumOf(group.items, "netWeight"), 3), fmtNumber(sumOf(group.items, "cbm"), 2)]);
      sheet.addRow([]);
    });
  }

  const hasContainerSplit = Array.isArray(containers) && containers.length >= 1;
  if (hasContainerSplit) {
    containers.forEach(c => {
      const containerItems = items.filter(i => (i.container_seq || 1) === c.seq && (parseFloat(i.roll) || 0) > 0);
      if (containerItems.length === 0) return;
      const headerRow = sheet.addRow([`Container ${String(c.seq).padStart(2, "0")}: ${c.code || "—"}`]);
      sheet.mergeCells(headerRow.number, 1, headerRow.number, NUM_COLS);
      headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
      headerRow.getCell(1).fill = HEADER_FILL;
      writeItemSections(containerItems);
      // Length only means anything when this container actually has a
      // Textile/DTF Film item in it — same reasoning as the PDF (see
      // packingList.js), dropped entirely instead of printed as "Length: 0"
      // for a Chemical/Accessory-only container.
      const containerHasTextile = containerItems.some(isTextileItem);
      addTotalsRow(
        "TOTAL:",
        [containerHasTextile ? `Length: ${fmtNumber(sumOf(containerItems, "totalLength"), 2)}` : "", "", "",
          (palletCount(c) ? `Packages: ${palletsText(palletCount(c))}` : `${packageLabel(containerItems)}: ${packagesText(containerItems)}`),
          `Gross Weight: ${fmtNumber(sumOf(containerItems, "grossWeight"), 3)} kg`, "",
          `Net Weight: ${fmtNumber(sumOf(containerItems, "netWeight"), 3)} kg`, "",
          `CBM: ${fmtNumber(sumOf(containerItems, "cbm"), 2)}`]
      );
      sheet.addRow([]);
    });
  } else {
    writeItemSections(items);
  }

  const anyTextile = items.some(isTextileItem);
  const grandTotalRow = sheet.addRow([
    `GRAND TOTAL:   ${anyTextile ? `Length: ${fmtNumber(sumOf(items, "totalLength"), 2)}   |   ` : ""}${grandPalletTotal(items, containers) ? `Packages: ${palletsText(grandPalletTotal(items, containers))}` : `${packageLabel(items)}: ${packagesText(items, totals.totalRoll)}`}   |   Gross Weight: ${fmtNumber(sumOf(items, "grossWeight"), 3)} kg   |   Net Weight: ${fmtNumber(sumOf(items, "netWeight"), 3)} kg   |   CBM: ${fmtNumber(sumOf(items, "cbm"), 2)}`,
  ]);
  sheet.mergeCells(grandTotalRow.number, 1, grandTotalRow.number, NUM_COLS);
  grandTotalRow.font = { bold: true };
  grandTotalRow.getCell(1).fill = LABEL_FILL;
  grandTotalRow.getCell(1).border = { top: HEADER_RULE, bottom: HEADER_RULE };

  sheet.addRow([]);

  // ── Shipment Details ─────────────────────────────────────────────────
  const shipTitleRow = sheet.addRow(["Shipment Details"]);
  sheet.mergeCells(shipTitleRow.number, 1, shipTitleRow.number, NUM_COLS);
  shipTitleRow.font = { bold: true, size: 12, color: { argb: theme.accentArgb } };
  shipTitleRow.getCell(1).border = { bottom: HEADER_RULE, top: HEADER_RULE };

  const addCenteredLine = text => {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, NUM_COLS);
    row.getCell(1).alignment = { horizontal: "center", wrapText: true };
    return row;
  };
  const addParty = (title, p) => {
    addCenteredLine(title).font = { bold: true };
    addCenteredLine(p.name || "—").font = { bold: true };
    addCenteredLine(p.address || "—");
    if (p.taxId) addCenteredLine(`CNPJ: ${p.taxId}`);
    if (p.tel) addCenteredLine(`Tel.: ${p.tel}`);
  };
  if (consignee || notifyParty) {
    addParty("Importer:", importer);
    if (consignee) { sheet.addRow([]); addParty("Consignee:", consignee); }
    if (notifyParty) { sheet.addRow([]); addParty("Notify Party:", notifyParty); }
  } else {
    addParty("Importer | Consignee | Notify Part:", importer);
  }

  return workbook;
}

module.exports = { buildPackingListWorkbook };
