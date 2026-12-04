// Per-user screen access + feature flags — who can see which sidebar
// tab, plus two narrower "can see this screen but not this one sensitive
// bit of it" flags. Keyed by username (lowercase, matches users.username)
// so adding a person or changing someone's access is a single edit here,
// not a hunt through server.js or App.jsx.
//
// `screens` mirrors the frontend's TABS ids exactly (see App.jsx's TABS
// array) — dashboard, quotations, proformas, orders, commercial,
// packing-lists, contracts, inspections, fin-suppliers, samples, products,
// clients, suppliers, freight-agents, reports.
//
// hideCommercialStatus: true means this person can open the Commercial
// Invoices screen (if they have that in `screens`) and the Dashboard (if
// they have that too) but never sees the Status (Pending/Paid) field or
// the "Pending Commercial Invoices" dashboard card — enforced both in the
// UI and by the backend stripping/ignoring `status` for these accounts
// (see server.js), so it isn't just hidden by CSS.
//
// hideMargin: true means the "Real Margin" indicator on the Product
// edit/create form is hidden for this person. This does NOT hide Cost
// Price or Sale Price themselves — several of the people this applies to
// (supplier negotiation, client quoting) genuinely need one or the other
// for their actual job, and hiding both numbers would break that. Only
// the derived "how much profit we make" callout is hidden, matching
// exactly what was asked for.
//
// canViewProfit: the opposite kind of flag (grant, not hide) — true only
// for the four people who should see an Order's real profitability (sale
// vs. product cost + agent/freight/loading cost from its Packing List(s),
// once the order is Completed) and be able to run the profitability
// report across orders. Missing/false for everyone else, including
// accounts with otherwise-full access like yukin — this is a distinct,
// narrower grant, not tied to hideMargin/hideCommercialStatus.
const ALL_SCREENS = [
  "dashboard", "quotations", "proformas", "orders", "commercial",
  "packing-lists", "contracts", "inspections", "fin-suppliers", "samples",
  "products", "clients", "suppliers", "freight-agents", "reports",
];

// "swift-hkag" is deliberately NOT part of ALL_SCREENS — it tracks the
// intercompany wire HKAG owes Ningbo per Commercial Invoice, which the
// client wants visible to only these four named people, not to every
// otherwise-full-access account (yukin has `screens: ALL_SCREENS` too, and
// must NOT pick this up automatically the way adding it to ALL_SCREENS
// itself would cause). So it's appended by hand onto just these four
// `screens` arrays instead.
const SWIFT_HKAG_SCREEN = "swift-hkag";

// Same reasoning, same four people — the Activity screen shows every
// create/edit/status-change/delete across the WHOLE system (see
// backend/activityLog.js + GET /api/activity), which is even more
// sensitive than Swift HKAG alone, so it rides along on the same
// restriction rather than getting its own separate flag.
const ACTIVITY_SCREEN = "activity";

const PERMISSIONS = {
  lucas:     { screens: [...ALL_SCREENS, SWIFT_HKAG_SCREEN, ACTIVITY_SCREEN], hideCommercialStatus: false, hideMargin: false, canViewProfit: true },
  martiello: { screens: [...ALL_SCREENS, SWIFT_HKAG_SCREEN, ACTIVITY_SCREEN], hideCommercialStatus: false, hideMargin: false, canViewProfit: true },
  gabriel:   { screens: [...ALL_SCREENS, SWIFT_HKAG_SCREEN, ACTIVITY_SCREEN], hideCommercialStatus: false, hideMargin: false, canViewProfit: true },
  juliana:   { screens: [...ALL_SCREENS, SWIFT_HKAG_SCREEN, ACTIVITY_SCREEN], hideCommercialStatus: false, hideMargin: false, canViewProfit: true },

  // Full access, but never sees Commercial Invoice status (screen or
  // Dashboard card) or the Product Real Margin indicator.
  yukin: { screens: ALL_SCREENS, hideCommercialStatus: true, hideMargin: true },

  // Dashboard added on top of each person's existing screens, restricted
  // the same way as yukin: hideCommercialStatus hides the "Pending
  // Commercial Invoices" dashboard card (and the Status field on the
  // Commercial Invoices screen itself, for max who already has that
  // screen), hideMargin hides the Real Margin indicator on Products.
  keke: {
    screens: ["dashboard", "quotations", "orders", "samples", "products", "suppliers"],
    hideCommercialStatus: true, hideMargin: true,
  },
  amber: {
    screens: ["dashboard", "suppliers", "products", "contracts", "orders", "fin-suppliers", "samples", "inspections", "proformas"],
    hideCommercialStatus: true, hideMargin: true,
  },
  max: {
    screens: ["dashboard", "orders", "proformas", "commercial", "packing-lists", "contracts", "products", "suppliers", "freight-agents"],
    hideCommercialStatus: true, hideMargin: true,
  },
  wang: {
    screens: ["dashboard", "quotations", "samples", "products", "suppliers", "inspections"],
    hideCommercialStatus: true, hideMargin: true,
  },
};

// Anyone not on the list above (shouldn't happen with a fixed 9-person
// team, but a new account added to `users` without a matching entry here
// should never silently inherit full access) gets nothing until someone
// adds them to PERMISSIONS.
const NO_ACCESS = { screens: [], hideCommercialStatus: true, hideMargin: true };

function permissionsFor(username) {
  return PERMISSIONS[String(username || "").toLowerCase()] || NO_ACCESS;
}

module.exports = { PERMISSIONS, ALL_SCREENS, SWIFT_HKAG_SCREEN, permissionsFor };
