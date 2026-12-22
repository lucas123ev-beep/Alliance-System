// Sends "status changed" e-mail notifications. This is triggered manually
// by whoever changes a status (see the recipient-picker modal on the
// frontend) — deliberately NOT automatic. The team decided the person
// making the change should choose who actually needs to know, instead of
// everyone getting pinged on every small status edit across the whole
// system.
//
// Sent via Resend's API (not Gmail SMTP — Google Workspace admin policy on
// this account blocks enabling 2-Step Verification, which Gmail requires
// before it'll issue an App Password) using the RESEND_API_KEY env var on
// Render — never committed to the repo. "From" address is systemupdates@
// hkag.co, which needs that domain (hkag.co) verified in the Resend
// dashboard before it can send to anyone outside the account owner's own
// inbox — see the setup steps shared separately.
const { Resend } = require('resend');
const cloudinary = require('cloudinary').v2; // already configured in server.js — same signed account used for backups/uploads
const fs = require('fs');
const path = require('path');
const { escapeHtml } = require('./pdf/helpers');

const FROM_ADDRESS = 'Alliance Flow <systemupdates@hkag.co>'; // no real inbox needed — Resend sends via the domain's verified DNS, not a Gmail mailbox

// Company logo. Gmail (and several other clients) strip inline base64
// "data:" image URIs from the message body — confirmed broken in testing,
// shows as an empty box — so instead of embedding the PNG straight into the
// HTML, it's uploaded once to Cloudinary (same account server.js already
// uses) and referenced by its hosted URL, which every client renders fine.
// The PNG lives as a real file (assets/hkag-logo-email.png), read + base64'd
// here at require-time rather than pasted inline as a giant string literal —
// an earlier version did that and the string came out silently truncated a
// few characters short (invalid base64 padding), which Cloudinary rejected
// with "Could not decode base64". Reading the actual file sidesteps that.
const LOGO_PATH = path.join(__dirname, 'assets', 'hkag-logo-email.png');
const LOGO_DATA_URI = `data:image/png;base64,${fs.readFileSync(LOGO_PATH).toString('base64')}`;

// Which screen/table each entityType corresponds to, in English for the
// e-mail itself (the rest of the app's UI is en/zh, never Portuguese, so
// these match that instead of the team's own spoken language). Also doubles
// as the whitelist of valid entityType values — anything not in this list
// is rejected by the route in server.js.
const ENTITY_LABELS = {
  orders: 'Order',
  quotations: 'Quotation',
  proformas: 'Proforma',
  'commercial-invoices': 'Commercial Invoice',
  contracts: 'Contract',
  'packing-lists': 'Packing List',
  inspections: 'Inspection',
  samples: 'Sample',
  'financial-suppliers': 'Supplier Payment',
  'financial-clients': 'Client Payment',
  'swift-hkag': 'Swift Transfer',
};

// Client payment status on Commercial Invoices, and the HKAG->Ningbo Swift
// transfer tracker, are the two cases the team wants restricted — only
// people who already have access to that screen (and, for Commercial
// Invoices specifically, aren't on the hideCommercialStatus list) can be
// picked as recipients or actually receive the e-mail, even if someone
// tried to force it via the API directly. Every other entity type has no
// restriction: any of the 9 accounts can be picked. See
// isEligibleForEntityType in server.js for the actual per-type permission
// check this only flags as needing one.
const RESTRICTED_ENTITY_TYPES = new Set(['commercial-invoices', 'swift-hkag']);

let resendClient = null;
function getResend() {
  if (resendClient) return resendClient;
  if (!process.env.RESEND_API_KEY) {
    console.warn('⚠️  RESEND_API_KEY not set — status-change e-mails will fail to send.');
  }
  resendClient = new Resend(process.env.RESEND_API_KEY);
  return resendClient;
}

function entityLabel(entityType) {
  return ENTITY_LABELS[entityType] || entityType;
}

function isRestricted(entityType) {
  return RESTRICTED_ENTITY_TYPES.has(entityType);
}

// The in-memory cache means this uploads at most once per running process
// (i.e. once per deploy/restart, on whichever e-mail happens to trigger it
// first) — every e-mail after that reuses the cached URL instead of
// re-uploading. Deliberately `overwrite: true` with a fixed public_id
// instead of trying to detect "already uploaded" server-side: simpler, and
// avoids relying on exactly how Cloudinary's overwrite:false behaves when
// the asset already exists (which is what silently broke this the first
// time — no error was thrown, but no URL came back either). Re-uploading a
// 9KB image once per restart costs nothing worth optimizing away. Returns
// null (never throws) on failure, so a Cloudinary hiccup degrades to
// "e-mail without a logo" instead of blocking the notification entirely.
let cachedLogoUrl = null;
async function getLogoUrl() {
  if (cachedLogoUrl) return cachedLogoUrl;
  try {
    const result = await cloudinary.uploader.upload(LOGO_DATA_URI, {
      public_id: 'exportflow/branding/hkag-logo-email',
      overwrite: true,
      invalidate: true, // purge the CDN copy so a new logo shows up right away
      resource_type: 'image',
    });
    cachedLogoUrl = result.secure_url;
  } catch (err) {
    console.error('Logo upload to Cloudinary failed:', err?.message || err);
  }
  return cachedLogoUrl;
}

// Downloads the attached file once (from its Cloudinary URL) so every
// recipient's e-mail can reuse the same in-memory copy instead of each one
// re-fetching it — called once per request in server.js, not per
// recipient. Returns null (never throws) on any failure, so a broken/slow
// attachment link degrades to "no attachment" instead of blocking the
// whole notification from sending.
async function fetchAttachment(url, filename) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    return { filename: filename || url.split('/').pop() || 'attachment', content: base64 };
  } catch (err) {
    console.error('Notification attachment download failed:', err.message);
    return null;
  }
}

// Plural counterpart for the "Notify status change" modal's multi-attachment
// support — `list` is [{url, name}, ...]. Resolves every URL in parallel
// (same "once per request, reused across every recipient" contract as
// fetchAttachment above) and drops any entry that fails to download instead
// of failing the whole notification over one bad link.
async function fetchAttachments(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const resolved = await Promise.all(list.map(a => fetchAttachment(a?.url, a?.name)));
  return resolved.filter(Boolean);
}

// `to` is a single address — the route in server.js calls this once per
// recipient rather than passing an array, so one bad/missing address for
// one person can't silently drop the e-mail to everyone else. `attachment`
// (if any) should already be a resolved { filename, content: Buffer } —
// see fetchAttachment above, meant to be called once and reused across
// every recipient of the same notification.
//
// `eventType` distinguishes the three things this can notify about:
// 'status_change' (the original feature — From/To line), 'created' (a new
// record just got made — recordLabel can be a single number or a
// comma-joined list, for the batch-generate cases like Contracts/
// Inspections that can produce several records from one action), and
// 'document' (someone generated a PDF/Excel for a record and chose to send
// it by e-mail instead of/as well as downloading it — always carries an
// `attachment`, and `documentLabel` says which document, e.g. "PDF" or
// "Payment Notice (20% Deposit)").
async function sendStatusChangeEmail({ to, entityType, recordLabel, oldStatus, newStatus, changedBy, message, attachment, attachments, eventType = 'status_change', documentLabel }) {
  // `attachments` (array, from the multi-attachment "Notify status change"
  // flow) takes priority; `attachment` (single object) stays supported for
  // the older single-document DocEmailModal caller, which still only ever
  // resolves one file.
  const resolvedAttachments = (Array.isArray(attachments) && attachments.length > 0)
    ? attachments
    : (attachment ? [attachment] : []);
  const label = entityLabel(entityType);
  const isCreated = eventType === 'created';
  const isDocument = eventType === 'document';

  const subject = isDocument
    ? `[Alliance Flow] ${documentLabel || 'Document'} — ${label} ${recordLabel}`
    : isCreated
    ? `[Alliance Flow] New ${label}: ${recordLabel}`
    : `[Alliance Flow] ${label} ${recordLabel} — status changed`;

  const text = (isDocument
    ? `${changedBy} sent the document "${documentLabel || 'Document'}" for ${label} ${recordLabel}. See the attachment.\n`
    : isCreated
    ? `${changedBy} created a new ${label}: ${recordLabel}.\n`
    : `${changedBy} changed the status of ${label} ${recordLabel}.\n\nFrom: ${oldStatus || '—'}\nTo: ${newStatus}\n`
  ) + (message ? `\nMessage from ${changedBy}:\n${message}\n` : '') + `\nOpen the system for more details.`;

  const bodyHtml = isDocument
    ? `<p><strong>${escapeHtml(changedBy)}</strong> sent the document <strong>${escapeHtml(documentLabel || 'Document')}</strong> for <strong>${escapeHtml(label)} ${escapeHtml(recordLabel)}</strong>. See the attachment.</p>`
    : isCreated
    ? `<p><strong>${escapeHtml(changedBy)}</strong> created a new <strong>${escapeHtml(label)}: ${escapeHtml(recordLabel)}</strong>.</p>`
    : `
      <p><strong>${escapeHtml(changedBy)}</strong> changed the status of <strong>${escapeHtml(label)} ${escapeHtml(recordLabel)}</strong>:</p>
      <table style="border-collapse: collapse; margin: 12px 0;">
        <tr><td style="padding: 4px 12px 4px 0; color:#666;">From</td><td style="padding:4px 0;">${escapeHtml(oldStatus || '—')}</td></tr>
        <tr><td style="padding: 4px 12px 4px 0; color:#666;">To</td><td style="padding:4px 0;"><strong>${escapeHtml(newStatus)}</strong></td></tr>
      </table>
    `;

  const logoUrl = await getLogoUrl();

  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 14px; color: #222;">
      ${bodyHtml}
      ${message ? `
      <p style="margin: 12px 0 4px; color:#666;">Message from ${escapeHtml(changedBy)}:</p>
      <p style="margin: 0 0 12px; padding: 10px 12px; background: #f5f5f5; border-radius: 6px; white-space: pre-wrap;">${escapeHtml(message)}</p>
      ` : ''}
      <div style="margin-top: 20px; padding-top: 16px; border-top: 1px solid #e5e5e5;">
        ${logoUrl ? `<img src="${logoUrl}" alt="HKAG — Hong Kong Alliance Global Trading Co. Ltd." width="180" style="display:block; width:180px; height:auto;" />` : ''}
        <p style="color:#999; font-size:12px; margin: 10px 0 0;">Alliance Flow — automatic notification, please do not reply to this e-mail.</p>
      </div>
    </div>
  `;
  const { error } = await getResend().emails.send({
    from: FROM_ADDRESS, to, subject, text, html,
    attachments: resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
  });
  if (error) throw new Error(error.message || 'Resend API error');
}

// Alert for a Packing List saved (after an explicit on-screen confirmation)
// with quantities that differ from the order's Supplier Contract(s) by the
// threshold or more — see computeQuantityVariance in server.js for how the
// figures are derived. `variances` is that function's output:
// [{ description, unit, contractQty, packingQty, diff, pct }].
async function sendQuantityVarianceEmail({ to, packingListNumber, orderNumber, client, changedBy, variances, threshold }) {
  const fmtQty = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
  const fmtSigned = n => `${n > 0 ? '+' : ''}${fmtQty(n)}`;
  const subject = `[Alliance Flow] Quantity difference ≥ ${threshold}% — Packing List ${packingListNumber}${orderNumber ? ` (Order ${orderNumber})` : ''}`;

  const text = `${changedBy} saved Packing List ${packingListNumber}${orderNumber ? ` (Order ${orderNumber}${client ? ` — ${client}` : ''})` : ''} with quantities that differ from the contract by ${threshold}% or more:\n\n` +
    variances.map(v => `- ${v.description}: contract ${fmtQty(v.contractQty)} ${v.unit} / packing list ${fmtQty(v.packingQty)} ${v.unit} (${fmtSigned(v.diff)} ${v.unit}, ${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}%)`).join('\n') +
    `\n\nOpen the system for more details.`;

  const cell = 'padding:6px 10px; border:1px solid #e5e5e5;';
  const rows = variances.map(v => `
    <tr>
      <td style="${cell}">${escapeHtml(v.description)}</td>
      <td style="${cell} text-align:right;">${escapeHtml(fmtQty(v.contractQty))} ${escapeHtml(v.unit)}</td>
      <td style="${cell} text-align:right;">${escapeHtml(fmtQty(v.packingQty))} ${escapeHtml(v.unit)}</td>
      <td style="${cell} text-align:right;">${escapeHtml(fmtSigned(v.diff))} ${escapeHtml(v.unit)}</td>
      <td style="${cell} text-align:right; color:#b91c1c;"><strong>${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}%</strong></td>
    </tr>`).join('');

  const logoUrl = await getLogoUrl();
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 14px; color: #222;">
      <p><strong>${escapeHtml(changedBy)}</strong> saved <strong>Packing List ${escapeHtml(packingListNumber)}</strong>${orderNumber ? ` (Order <strong>${escapeHtml(orderNumber)}</strong>${client ? ` — ${escapeHtml(client)}` : ''})` : ''} with quantities that differ from the contract by <strong>${threshold}% or more</strong>:</p>
      <table style="border-collapse: collapse; margin: 12px 0; font-size: 13px;">
        <tr style="background:#f5f5f5;">
          <th style="${cell} text-align:left;">Product</th>
          <th style="${cell} text-align:right;">Contract</th>
          <th style="${cell} text-align:right;">Packing List</th>
          <th style="${cell} text-align:right;">Difference</th>
          <th style="${cell} text-align:right;">%</th>
        </tr>
        ${rows}
      </table>
      <div style="margin-top: 20px; padding-top: 16px; border-top: 1px solid #e5e5e5;">
        ${logoUrl ? `<img src="${logoUrl}" alt="HKAG — Hong Kong Alliance Global Trading Co. Ltd." width="180" style="display:block; width:180px; height:auto;" />` : ''}
        <p style="color:#999; font-size:12px; margin: 10px 0 0;">Alliance Flow — automatic notification, please do not reply to this e-mail.</p>
      </div>
    </div>
  `;
  const { error } = await getResend().emails.send({ from: FROM_ADDRESS, to, subject, text, html });
  if (error) throw new Error(error.message || 'Resend API error');
}

module.exports = { sendStatusChangeEmail, sendQuantityVarianceEmail, fetchAttachment, fetchAttachments, entityLabel, isRestricted, ENTITY_LABELS };
