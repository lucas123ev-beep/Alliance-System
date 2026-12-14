const { wrapDocument, icon, renderMultiCompanyHeader, applyTheme } = require("./layout");
const { escapeHtml, fmtDateLong, fmtNumber, fmtMoney, amountToWords, currencyLabel } = require("./helpers");
const { renderItemSections } = require("./itemSections");
const { partyCard } = require("./salesInvoice");
const ACQ = require("./acquisitionCompanies");

// Internal/pre-sale document — issued before an Order (and its
// acquisition_company decision) exists, so it deliberately leaves out
// everything only relevant from that point on: bank information, shipment/
// incoterm details, signature box. Otherwise matches the same layout/
// structure as Proforma and Commercial Invoice (see salesInvoice.js) —
// same category-aware item table(s) (Textile vs. Chemical vs. everything
// else, each with their own peculiarities — see itemSections.js) and the
// same client party card, just with a per-item photo column added (pulled
// from that product's own registered media — see firstProductImage in
// server.js) so the client can recognize what's being quoted at a glance.
//
// params:
//   number, date, client: { name, address, taxId, tel }, priceValidity,
//   portOfLoading, portOfDischarge, currency
//   items: same normalizeSalesItem()-shaped array the other templates use,
//     plus imageUrl (set by the caller)
//   totalAmount, freightValue: optional CIF freight charged to the client,
//     shown as its own line and folded into the Grand Total below it
//   acq: optional acquisition company (see acquisitionCompanies.js) — once
//     the Quotation screen's own Acquisition Company field is filled in,
//     this shows that single entity's own header/theme (navy/HKAG or
//     gray/Ningbo, matching Proforma/Commercial Invoice/Packing List)
//     instead of the older ambiguous "both companies stacked" header used
//     when no decision has been made yet at Quotation stage.
function renderQuotation(params) {
  const { number, date, client, priceValidity, portOfLoading, portOfDischarge, currency, items, totalAmount, freightValue, insuranceValue, packingDescription, acq } = params;

  // Picks navy/HKAG vs. gray/Ningbo for every icon() call below — no-op
  // (stays navy) when acq is null, matching the multi-company header case.
  applyTheme(acq);

  const sectionsHtml = renderItemSections(items, currency, { showImage: true });
  const freight = parseFloat(freightValue) || 0;
  const insurance = parseFloat(insuranceValue) || 0;
  const grandTotal = (parseFloat(totalAmount) || 0) + freight + insurance;

  const body = `
    <div class="doc-meta-row">
      <div><strong>Number:</strong> ${escapeHtml(number)}</div>
      <div><strong>Date:</strong> ${fmtDateLong(date)}</div>
    </div>
    <table class="meta-table">
      <tr>
        <td>${icon("user")}<strong>Client:</strong> ${escapeHtml(client?.name || "—")}</td>
        <td>${icon("calendar")}<strong>Price Validity:</strong> ${priceValidity ? fmtDateLong(priceValidity) : "—"}</td>
      </tr>
      <tr>
        <td>${icon("anchor")}<strong>Port of Loading:</strong> ${escapeHtml(portOfLoading || "—")}</td>
        <td>${icon("ship")}<strong>Port of Discharge:</strong> ${escapeHtml(portOfDischarge || "—")}</td>
      </tr>
    </table>

    ${sectionsHtml}

    <table class="items-table" style="margin-top:4px;">
      <tbody>
        ${freight > 0 ? `<tr><td class="num" style="text-align:right;">Total of Ocean Cost: ${fmtMoney(freight, currency)}</td></tr>` : ""}
        ${insurance > 0 ? `<tr><td class="num" style="text-align:right;">Total of Insurance Cost: ${fmtMoney(insurance, currency)}</td></tr>` : ""}
        <tr class="totals-row">
          <td class="num" style="text-align:right;">Grand Total Amount: ${fmtMoney(grandTotal, currency)}</td>
        </tr>
      </tbody>
    </table>

    <div class="footer-grid" style="margin-top:14px;">
      <div style="flex:1.2; display:flex; flex-direction:column;">
        <div class="total-box" style="flex:1;">
          <div class="label">Total Quotation Value</div>
          <div class="value">${escapeHtml(currencyLabel(currency))} ${fmtNumber(grandTotal, 2)}</div>
          <div class="words">${escapeHtml(amountToWords(grandTotal, currency))}</div>
        </div>
      </div>
      <div style="flex:1; display:flex; flex-direction:column;">
        ${partyCard("Client", client || {}, "flex:1;")}
      </div>
    </div>

    ${packingDescription && String(packingDescription).trim() ? `
    <div class="footer-grid" style="margin-top:10px;">
      <div class="card">
        <div class="card-title">${icon("file")}Packing List Description</div>
        <p>${escapeHtml(String(packingDescription).trim()).replace(/\r?\n/g, "<br>")}</p>
      </div>
    </div>` : ""}

    <div class="footer-note">This Quotation is issued for reference purposes only, does not constitute a sales contract, and is subject to change without prior notice${priceValidity ? ` after ${escapeHtml(fmtDateLong(priceValidity))}` : ""}.</div>
  `;

  // Once an Acquisition Company has actually been chosen on the Quotation,
  // show that single entity's own header (address/bank contact/logo, themed
  // navy or gray) instead of the older "both companies" placeholder header —
  // still falls back to that for older Quotations saved before this field
  // existed, or ones left blank.
  const header = acq ? undefined : renderMultiCompanyHeader([ACQ.HK.name, ACQ.NINGBO.name]);
  return wrapDocument({ title: "QUOTATION", acq, header, body });
}

module.exports = { renderQuotation };
