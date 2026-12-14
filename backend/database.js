const Database = require('better-sqlite3');
const path = require('path');

const dbPath = process.env.NODE_ENV === 'production'
  ? '/data/pedidos.db'
  : path.join(__dirname, 'pedidos.db');
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    client TEXT NOT NULL,
    supplier TEXT,
    product TEXT,
    value REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    production_lead_time INTEGER,
    delivery_days INTEGER,
    shipment_date TEXT,
    arrival_date TEXT,
    incoterm TEXT,
    payment_terms TEXT,
    port_of_loading TEXT,
    port_of_discharge TEXT,
    acquisition_company TEXT DEFAULT '',
    container TEXT DEFAULT '',
    container_qty REAL,
    -- Freight charged TO THE CLIENT when the deal is negotiated CIF (the
    -- client pays extra on top of the goods themselves for the shipping) —
    -- separate from the Packing List's agent/freight/loading cost fields,
    -- which are what the company itself pays a forwarder. Shown as its own
    -- line on the Quotation/Proforma/Commercial Invoice PDFs and Excel
    -- exports, added into the Grand Total there, and counted as ordinary
    -- revenue (added to Sale Total) in the Order Profitability report — see
    -- computeOrderProfitability in server.js. Same currency as the document
    -- itself, no separate currency field.
    freight_value TEXT DEFAULT '',
    notes TEXT,
    status TEXT DEFAULT 'Pending',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    -- Chinese name/color, entered by hand alongside the English ones — the
    -- Purchase Contract PDF is a bilingual document sent to the Chinese
    -- factory, so it prints these under the English Product Name/Color
    -- instead of leaving the factory to translate on their own.
    name_zh TEXT DEFAULT '',
    color_zh TEXT DEFAULT '',
    description TEXT,
    unit TEXT DEFAULT 'unit',
    ncm TEXT DEFAULT '',
    hs_code TEXT DEFAULT '',
    color TEXT DEFAULT '',
    -- The client's OWN color reference/code for this item (e.g. a Pantone
    -- number or the client's internal color naming) — separate from the
    -- color column above, which is this company's own description of the
    -- color. Printed
    -- directly under Color on the Commercial Invoice/Proforma/Packing List
    -- PDFs so the client can match a line item to their own paperwork.
    client_color_code TEXT DEFAULT '',
    width TEXT,
    width_unit TEXT DEFAULT 'cm',
    height TEXT,
    height_unit TEXT DEFAULT 'cm',
    thickness TEXT,
    thickness_unit TEXT DEFAULT 'mm',
    weight TEXT,
    weight_unit TEXT DEFAULT 'kg',
    unit_cost REAL DEFAULT 0,
    cost_currency TEXT DEFAULT 'USD',
    sale_price REAL DEFAULT 0,
    sale_currency TEXT DEFAULT 'USD',
    cost_per_meter REAL DEFAULT 0,
    sale_per_meter REAL DEFAULT 0,
    category TEXT,
    supplier TEXT,
    media TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- One row per detected change to a product's registered Cost or Sale
  -- rate (the same per-basis figure productRate()/priceFieldFor() compute —
  -- per meter/liter/ton/unit/pair, never the raw stored column that can be
  -- a per-roll total for Textile). Written automatically whenever the
  -- relevant field actually changes on save (see priceFieldFor/
  -- recordPriceHistory in server.js) — never edited by hand. Powers the
  -- Price History screen (chart + table) opened from the product form.
  CREATE TABLE IF NOT EXISTS product_price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    field TEXT NOT NULL,
    old_value REAL,
    new_value REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    changed_by TEXT,
    changed_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id),
    product_name TEXT NOT NULL,
    product_code TEXT,
    supplier TEXT,
    quantity REAL NOT NULL,
    unit TEXT DEFAULT 'unit',
    unit_price REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    total REAL DEFAULT 0,
    total_weight REAL,
    total_meterage REAL,
    cost_price REAL,
    cost_currency TEXT,
    category TEXT,
    sale_per_meter REAL,
    cost_per_meter REAL,
    sale_per_liter REAL,
    cost_per_liter REAL,
    sale_pct REAL,
    target_price REAL,
    target_price_unit TEXT,
    height REAL,
    height_unit TEXT DEFAULT 'cm'
  );

  CREATE TABLE IF NOT EXISTS samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT DEFAULT '',
    product_id INTEGER REFERENCES products(id),
    product_name TEXT NOT NULL,
    category TEXT,
    client TEXT NOT NULL,
    requested_date TEXT NOT NULL,
    sent_date TEXT,
    feedback_date TEXT,
    status TEXT DEFAULT 'Requested',
    notes TEXT,
    media TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS quotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT UNIQUE NOT NULL,
    client TEXT,
    suppliers TEXT,
    -- Which of the two trading entities (HK / NINGBO) this quote is under —
    -- same field as proformas/orders. Set here so "Generate Proforma" can
    -- carry it straight over instead of making someone re-pick it a second
    -- time for a deal already scoped at the Quotation stage.
    acquisition_company TEXT DEFAULT '',
    currency TEXT DEFAULT 'USD',
    deadline TEXT,
    -- When the supplier's quoted price itself expires — separate from the
    -- deadline column (which is when a reply/decision is due). A quotation
    -- can need an answer by one date while the price it's quoting is only
    -- firm until an earlier or later one, depending on the supplier's terms.
    price_validity TEXT,
    -- Mirrors the same fields on proformas/orders (see PortAutocomplete on
    -- the frontend) — captured at Quotation stage so "Generate Proforma"
    -- can carry them straight over instead of making someone re-pick both
    -- ports a second time for a shipment that was already scoped here.
    port_of_loading TEXT,
    port_of_discharge TEXT,
    -- Freight charged to the client (CIF deals) — see the matching column
    -- on orders above for the full explanation. Carried over to Proforma/
    -- Order by "Generate Proforma"/"Create Order" the same way the ports are.
    freight_value TEXT DEFAULT '',
    specifications TEXT,
    notes TEXT,
    status TEXT DEFAULT 'Open',
    media TEXT,
    items TEXT,
    total REAL,
    target_price REAL,
    -- Supplier questionnaire builder (see the "Questionnaire" button on the
    -- Quotations list) — a JSON blob: { language: "pt"|"en"|"zh", photos: [
    -- { title, imageUrl, questions: [{ presetKey, text, options: [...] }] }
    -- ] }. presetKey (when set) points into the STANDARD_QUESTIONS
    -- dictionary in server.js so a standard question's text always follows
    -- whatever language is picked; text is only used for custom (freely
    -- typed) questions, which never get auto-translated. Generated into a
    -- fillable .xlsx (checkboxes per option + an Observation column) via
    -- GET /api/quotations/:id/questionnaire-xlsx, meant to be sent to the
    -- supplier for them to fill in and send back.
    questionnaire TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS proformas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
    quotation_id INTEGER REFERENCES quotations(id) ON DELETE SET NULL,
    number TEXT UNIQUE NOT NULL,
    issue_date TEXT NOT NULL,
    validity TEXT,
    client TEXT NOT NULL,
    total REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    status TEXT DEFAULT 'Draft',
    notes TEXT,
    acquisition_company TEXT DEFAULT '',
    incoterm TEXT,
    way_of_shipment TEXT DEFAULT 'By Sea',
    port_of_loading TEXT,
    port_of_discharge TEXT,
    -- Freight charged to the client (CIF deals) — see the matching column
    -- on orders above for the full explanation.
    freight_value TEXT DEFAULT '',
    supplier TEXT,
    payment_terms TEXT,
    production_days INTEGER,
    delivery_days INTEGER,
    items TEXT,
    -- Internal Ningbo -> Hong Kong back-to-back Proforma data — see the
    -- matching migration entries further down for the full explanation.
    ningbo_way_of_shipment TEXT DEFAULT '',
    ningbo_incoterm TEXT DEFAULT '',
    ningbo_payment_terms TEXT DEFAULT '',
    ningbo_items TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS supplier_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    contract_number TEXT UNIQUE NOT NULL,
    supplier TEXT NOT NULL,
    sign_date TEXT NOT NULL,
    delivery_date TEXT,
    total REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    status TEXT DEFAULT 'Draft',
    notes TEXT,
    items_json TEXT,
    -- Which entity (HK / NINGBO) issues this Purchase Contract as Buyer —
    -- independent of the linked Order's own acquisition_company (which
    -- only drives client-facing invoicing), since Lucas wants the choice of
    -- who buys FROM the supplier to be its own explicit decision, not
    -- silently inherited. Defaults to NINGBO (purchasing from Chinese
    -- factories normally runs through the Ningbo entity), but any contract
    -- can be issued as HK instead — see pdf/contract.js for how the two
    -- print with their own logo/accent color and Buyer bank block.
    acquisition_company TEXT DEFAULT 'NINGBO',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS commercial_invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    number TEXT UNIQUE NOT NULL,
    issue_date TEXT NOT NULL,
    client TEXT,
    total REAL,
    currency TEXT DEFAULT 'USD',
    status TEXT DEFAULT 'Pending',
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    -- Which specific order_items row this inspection covers. Even when
    -- several products on the same order share one supplier, each physical
    -- product still needs its own inspection -- so inspections are generated
    -- and tracked per item, not per order. NULL is kept possible (ON DELETE
    -- SET NULL, and also for inspections created before this column existed,
    -- or logged without an item from the standalone Inspections tab) so
    -- existing/legacy records don't break.
    order_item_id INTEGER REFERENCES order_items(id) ON DELETE SET NULL,
    -- Denormalized copy of the item's product name at generation time, so
    -- the inspection keeps a readable label even if the order_item is later
    -- edited/deleted, and so list/report views don't need an extra join.
    product_name TEXT,
    number TEXT,
    inspection_date TEXT,
    inspector TEXT,
    result TEXT DEFAULT 'Pending',
    observations TEXT,
    media TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Tracks the international wire (SWIFT copy) the Hong Kong entity has to
  -- send Ningbo for goods it collected payment for from the client — a
  -- separate intercompany settlement from what the client itself pays HKAG
  -- (Commercial Invoice) or what Ningbo pays the factory (Supplier Flow).
  -- One row is created automatically whenever a Commercial Invoice is
  -- generated for an Order whose acquisition_company is "HK" (see the
  -- POST /api/commercial-invoices handler in server.js) — never for Ningbo
  -- orders, since there's no HK->Ningbo transfer to track on those.
  -- Deliberately its own table rather than reusing financial_suppliers/
  -- financial_clients: this is neither a client receivable nor a supplier
  -- payable, and it also needs the media/attachment behavior those two
  -- tables don't have (see Inspections above, which this otherwise mirrors
  -- for the "attach the proof, flag Missing if absent" part).
  CREATE TABLE IF NOT EXISTS swift_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    commercial_invoice_id INTEGER REFERENCES commercial_invoices(id) ON DELETE SET NULL,
    -- Swift HKAG tracks the intercompany wire Hong Kong sends Ningbo — has
    -- NO relation to Supplier Contracts/Supplier Flow (that's HKAG/Ningbo
    -- paying the factory, a separate leg entirely). Generated by an
    -- explicit "Generate Swift Transfer" button on the Proforma's own
    -- Ningbo -> HKAG Internal Proforma popup (see NingboInternalForm on the
    -- frontend and POST /api/proformas/:id/generate-swift below), using
    -- that popup's own Item Values total/currency and Payment Terms — one
    -- Swift row per Proforma, re-clicking the button updates this same row
    -- (amount/currency/notes) instead of creating a duplicate.
    proforma_id INTEGER REFERENCES proformas(id) ON DELETE SET NULL,
    -- Same number as whatever triggered this row (e.g. the Commercial
    -- Invoice's "HKAG 084", or now the Proforma's own number) — easy to
    -- match the two up visually, no separate numbering sequence to maintain.
    number TEXT,
    date TEXT,
    amount REAL,
    currency TEXT DEFAULT 'USD',
    status TEXT DEFAULT 'Pending',
    -- Still available for manually splitting a transfer into Deposit/
    -- Balance (edited directly on the Swift HKAG screen, same UI as
    -- Supplier Flow's own schedule fields) — no longer auto-derived from
    -- anything, since the Internal Proforma's own Payment Terms is just
    -- freeform text with no fixed schedule shape to parse.
    payment_schedule TEXT DEFAULT '100',
    due_date TEXT,
    due_date_2 TEXT,
    -- Only meaningful when status is "Partial" — same convention as
    -- financial_suppliers.paid_amount.
    paid_amount REAL DEFAULT 0,
    paid_date TEXT,
    media TEXT,
    notes TEXT,
    updated_by TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS financial_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    client TEXT NOT NULL,
    description TEXT,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    due_date TEXT NOT NULL,
    paid_date TEXT,
    status TEXT DEFAULT 'Pending',
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS financial_suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    supplier TEXT NOT NULL,
    description TEXT,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    due_date TEXT NOT NULL,
    -- Due date for the SECOND installment of a split Payment Schedule
    -- (e.g. the 70% Balance in "30% Deposit / 70% Balance") — due_date
    -- above covers the first installment (or the whole amount, for a plain
    -- 100% schedule). See PAYMENT_SCHEDULES on the frontend and
    -- backend/paymentSchedules.js for the schedule codes this pairs with.
    due_date_2 TEXT,
    paid_date TEXT,
    status TEXT DEFAULT 'Pending',
    notes TEXT,
    contract_id INTEGER REFERENCES supplier_contracts(id) ON DELETE SET NULL,
    items_json TEXT,
    payer TEXT,
    payment_method TEXT DEFAULT '网银汇款 Online bank payment',
    applicant TEXT,
    approved_by TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_name TEXT NOT NULL,
    address TEXT,
    address2 TEXT,
    address_number TEXT,
    neighborhood TEXT,
    city TEXT,
    state TEXT,
    zip_code TEXT,
    country TEXT,
    email TEXT,
    phone TEXT,
    contact_name TEXT,
    payment_terms TEXT,
    tax_id TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS packing_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    number TEXT UNIQUE NOT NULL,
    date TEXT NOT NULL,
    way_of_shipment TEXT DEFAULT 'By Sea',
    country_of_origin TEXT DEFAULT 'China',
    country_of_acquisition TEXT,
    port_of_origin TEXT,
    port_of_destination TEXT,
    incoterm TEXT,
    manufacturer TEXT,
    manufacturer_address TEXT,
    items_json TEXT,
    total_length REAL,
    total_roll REAL,
    total_gross_weight REAL,
    total_net_weight REAL,
    total_cbm REAL,
    status TEXT DEFAULT 'Draft',
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_name TEXT NOT NULL,
    trade_name TEXT,
    address TEXT,
    address2 TEXT,
    address_number TEXT,
    neighborhood TEXT,
    city TEXT,
    state TEXT,
    zip_code TEXT,
    country TEXT,
    email TEXT,
    phone TEXT,
    contact_name TEXT,
    payment_terms TEXT,
    product_types TEXT,
    notes TEXT,
    beneficiary_name TEXT,
    bank_name TEXT,
    bank_branch TEXT,
    account_number TEXT,
    swift_code TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Supplier quality evaluations -- one row per incident. Every supplier
  -- starts at 5 stars; each row here nudges that number down (a problem)
  -- and back up (however that problem got resolved). Both sides are logged
  -- together on purpose -- "wrong colors delivered" only means something
  -- once you also know whether the fix was a full reprint or just a small
  -- discount, so a single incident always carries both a problem and its
  -- solution, not two separate free-floating logs. problem_points is always
  -- <= 0, solution_points is always >= 0; the point values themselves come
  -- from the fixed preset lists in supplierEvaluationOptions.js (never
  -- trusted from the client) so scoring stays consistent across every
  -- supplier instead of depending on whatever number someone typed in.
  -- The current rating is never stored -- it's recomputed on read as
  -- clamp(5 + SUM(problem_points) + SUM(solution_points), 0, 5) so it can
  -- never drift out of sync with the incident history.
  CREATE TABLE IF NOT EXISTS supplier_evaluations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    problem_key TEXT NOT NULL,
    problem_label TEXT NOT NULL,
    problem_points REAL NOT NULL,
    problem_notes TEXT,
    solution_key TEXT NOT NULL,
    solution_label TEXT NOT NULL,
    solution_points REAL NOT NULL,
    solution_notes TEXT,
    created_by TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Freight forwarding agents — a lean registry (just who to contact, not a
  -- full CRM record like Clients/Suppliers) since the only other place they
  -- get used is a searchable picker on the Packing List screen.
  CREATE TABLE IF NOT EXISTS freight_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_name TEXT NOT NULL,
    contact_name TEXT,
    email TEXT,
    phone TEXT,
    notes TEXT,
    updated_by TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Generic key/value store — currently only holds the last successfully
  -- fetched currency exchange rate snapshot (key 'fx_rates'), so that if
  -- the live rate provider is briefly unreachable, or the server just
  -- restarted, Cost/Sale Price currency conversion (Products screen's
  -- real-margin calculation) still has *some* recent rate to fall back on
  -- instead of failing outright. See getFxRates() in server.js.
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT DEFAULT (datetime('now'))
  );

  -- Real per-person accounts, replacing the old single shared frontend
  -- password. One row per team member; password_hash is a bcrypt hash,
  -- never the plain password.
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    email TEXT,
    must_change_password INTEGER DEFAULT 1,
    -- Login lockout: counts consecutive failed attempts, reset to 0 on a
    -- successful login. Once it hits the threshold (see auth.js), locked_until
    -- gets set to a few minutes in the future and login is refused until
    -- then, regardless of whether the password given is actually correct.
    failed_attempts INTEGER DEFAULT 0,
    locked_until TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Opaque bearer tokens issued on login. Stored server-side so logout (or
  -- an admin revoking access) just deletes the row — no JWT secret to
  -- manage, no way to keep using a token after it's deleted.
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now')),
    last_seen_at TEXT DEFAULT (datetime('now'))
  );

  -- In-app notification inbox — one row per recipient, written alongside
  -- (not instead of) the e-mail sent via Resend (see backend/notifications.js
  -- and the /api/notifications/status-change route). Written regardless of
  -- whether the e-mail itself succeeds, so a bounced/slow e-mail never hides
  -- the notification from the person's in-app inbox.
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_username TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    record_label TEXT,
    event_type TEXT NOT NULL DEFAULT 'status_change',
    old_status TEXT,
    new_status TEXT,
    document_label TEXT,
    message TEXT,
    sender_name TEXT,
    attachment_url TEXT,
    attachment_name TEXT,
    -- One id per POST /api/notifications/status-change call, stamped on
    -- every recipient's row that call inserts — lets the detail view answer
    -- "who else got this one" (see GET /api/notifications/inbox/:id/recipients)
    -- by grouping on this instead of guessing from matching timestamps.
    batch_id TEXT,
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_username, created_at);

  -- "Observações/Perguntas" thread on each Quotation — a simple chat log
  -- (one row per message, never edited/deleted) so the team can leave notes
  -- and questions for each other on a specific quotation. author_name is a
  -- snapshot of who wrote it, like updated_by elsewhere, so history still
  -- reads correctly if a user's display name changes later.
  CREATE TABLE IF NOT EXISTS quotation_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quotation_id INTEGER NOT NULL,
    author_username TEXT,
    author_name TEXT,
    message TEXT,
    attachments_json TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_quotation_comments_q ON quotation_comments(quotation_id, created_at);

  -- Cross-entity audit trail — separate from the notifications table above:
  -- notifications is a per-recipient, opt-in e-mail inbox (only fires for
  -- the specific create/status-change/document events each screen wires up,
  -- and only to whoever was actually picked as a recipient), while this is
  -- a blanket record of every create/update/status-change/delete across the
  -- whole system, written automatically by the activityLogger middleware
  -- (see backend/activityLog.js) regardless of who's notified about it.
  -- Feeds the "Activity" screen, visible only to the same four people who
  -- already see Swift HKAG (see permissions.js) — Lucas asked for this
  -- after finding out notifications don't (and shouldn't) cover everything.
  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    record_label TEXT,
    action TEXT NOT NULL, -- 'created' | 'updated' | 'status_changed' | 'deleted'
    detail TEXT,
    actor TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_activity_log_created_at ON activity_log(created_at);
`);

// ─── Defensive migrations for pre-existing databases (e.g. Render disk) ──────
// The CREATE TABLE IF NOT EXISTS statements above only take effect for
// brand-new tables. For tables that already exist (production), we add any
// column that might be missing. Each ADD COLUMN is wrapped so an
// already-present column ("duplicate column name") is silently ignored —
// this file can be run safely against both a fresh DB and the live one.
const migrations = [
  // The notifications table itself is brand new (created above), but this
  // exact deploy already went live once without these two columns — so
  // whoever's Render disk created the table in that brief window needs them
  // added the normal migration way, same as any other pre-existing table.
  ['notifications', 'attachment_url', 'TEXT'],
  ['notifications', 'attachment_name', 'TEXT'],
  ['notifications', 'batch_id', 'TEXT'],
  // Full multi-attachment list ([{url,name}, ...] JSON) for notifications
  // sent with more than one file — attachment_url/attachment_name above
  // still get populated with just the FIRST entry so any old code (or the
  // single-attachment DocEmailModal path) that only reads those two columns
  // keeps working unchanged.
  ['notifications', 'attachments_json', 'TEXT'],
  // Insurance charged to the client, alongside freight_value (the Ocean/Air
  // cost) — both fold into the CIF grand total on Proforma/Commercial/Quotation.
  // Supporting files on a Supplier Contract (signed copy, photos, videos...) —
  // same JSON [{url,name}] shape used by Inspections/Samples/Packing Lists.
  ['supplier_contracts', 'media', 'TEXT'],
  ['commercial_invoices', 'media', 'TEXT'],
  ['quotations', 'insurance_value', "TEXT DEFAULT ''"],
  // Free-text Packing List description typed by hand on a Quotation (printed on its PDF).
  ['quotations', 'packing_description', 'TEXT'],
  ['orders', 'insurance_value', "TEXT DEFAULT ''"],
  ['proformas', 'insurance_value', "TEXT DEFAULT ''"],
  ['orders', 'acquisition_company', "TEXT DEFAULT ''"],
  ['orders', 'container', "TEXT DEFAULT ''"],
  ['orders', 'container_qty', 'REAL'],
  ['products', 'ncm', "TEXT DEFAULT ''"],
  ['products', 'hs_code', "TEXT DEFAULT ''"],
  ['products', 'color', "TEXT DEFAULT ''"],
  ['products', 'width_unit', "TEXT DEFAULT 'cm'"],
  ['products', 'height_unit', "TEXT DEFAULT 'cm'"],
  ['products', 'thickness_unit', "TEXT DEFAULT 'mm'"],
  ['products', 'weight_unit', "TEXT DEFAULT 'kg'"],
  ['products', 'cost_per_meter', 'REAL DEFAULT 0'],
  ['products', 'sale_per_meter', 'REAL DEFAULT 0'],
  ['products', 'media', 'TEXT'],
  // Liquid/chemical goods (sold in drums/barrels) — the liter equivalent of
  // height/cost_per_meter/sale_per_meter for Textile rolls.
  ['products', 'volume', 'REAL'],
  ['products', 'volume_unit', "TEXT DEFAULT 'L'"],
  ['products', 'cost_per_liter', 'REAL DEFAULT 0'],
  ['products', 'sale_per_liter', 'REAL DEFAULT 0'],
  // Registered default margin % for this product — carried over as the
  // starting Margin % on any Quotation item created from it (instead of
  // always starting at 0), since it's usually the same standard margin
  // reused quote after quote.
  ['products', 'sale_pct', 'REAL'],
  // Weight of the empty cardboard/plastic tube core inside a Textile/DTF
  // Film roll — needed to compute an accurate Gross Weight in the Packing
  // List (Gross = Net + tube_weight × roll count), since the tube itself
  // isn't part of the sellable net goods weight.
  ['products', 'tube_weight', 'REAL'],
  ['products', 'tube_weight_unit', "TEXT DEFAULT 'kg'"],
  // Split-payment schedule for a Supplier Payment, e.g. "20/80" (20% deposit
  // + 80% balance) or "50/50" — "100" (or blank) means a single payment.
  // Each installment gets its own Payment Notice (see the
  // payment-notice-xlsx route's ?pct=&label= params).
  ['financial_suppliers', 'payment_schedule', "TEXT DEFAULT '100'"],
  // Multi-container shipments: JSON array of { seq, code } — one entry per
  // physical container the order ships in. When there's more than one, each
  // item row in items_json also carries a matching container_seq so the
  // Packing List (and the Commercial Invoice's shipment summary) can group
  // goods by which container they're loaded into, same as the client's own
  // reference documents (each container gets its own "Container 0N: CODE"
  // section with its own subtotal).
  ['packing_lists', 'containers_json', 'TEXT'],
  ['order_items', 'product_code', 'TEXT'],
  ['order_items', 'supplier', 'TEXT'],
  ['order_items', 'currency', "TEXT DEFAULT 'USD'"],
  ['order_items', 'total_weight', 'REAL'],
  ['order_items', 'total_meterage', 'REAL'],
  ['order_items', 'cost_price', 'REAL'],
  ['order_items', 'cost_currency', 'TEXT'],
  ['order_items', 'category', 'TEXT'],
  ['order_items', 'sale_per_meter', 'REAL'],
  ['order_items', 'cost_per_meter', 'REAL'],
  ['order_items', 'sale_per_liter', 'REAL'],
  ['order_items', 'cost_per_liter', 'REAL'],
  ['order_items', 'sale_pct', 'REAL'],
  ['order_items', 'target_price', 'REAL'],
  ['order_items', 'target_price_unit', 'TEXT'],
  // Per-item override of the product's registered roll length — lets a
  // Quotation/Order item use a different meterage than what's registered on
  // the product (e.g. a custom roll length requested by the client), still
  // feeding into the same Total Weight / Total Meterage calculations.
  ['order_items', 'height', 'REAL'],
  ['order_items', 'height_unit', "TEXT DEFAULT 'cm'"],
  // Per-product inspections: which order_items row an inspection covers, and
  // a denormalized product name for it. See the CREATE TABLE comment above
  // for why -- existing databases need these added via migration since
  // CREATE TABLE IF NOT EXISTS only applies to brand-new tables.
  // Plain INTEGER here (no REFERENCES clause) matching every other migration
  // entry in this list -- SQLite's ALTER TABLE ADD COLUMN historically has
  // rough edges with inline foreign-key clauses, so the FK relationship is
  // only declared in the CREATE TABLE above (for brand-new databases) and
  // documented here in comments; it isn't enforced either way since this
  // app never turns on PRAGMA foreign_keys.
  ['inspections', 'order_item_id', 'INTEGER'],
  // Factory/supplier an inspection covers — inspections are generated per
  // supplier (same factory = one inspection, even across several products or
  // colors), not per item. product_name then holds all that supplier's
  // product names and order_item_id just the first item (kept for legacy).
  ['inspections', 'supplier', 'TEXT'],
  ['inspections', 'product_name', 'TEXT'],
  ['samples', 'code', "TEXT DEFAULT ''"],
  ['samples', 'product_id', 'INTEGER'],
  ['samples', 'feedback_date', 'TEXT'],
  ['samples', 'media', 'TEXT'],
  ['proformas', 'quotation_id', 'INTEGER'],
  ['quotations', 'price_validity', 'TEXT'],
  // See the CREATE TABLE comment above — lets "Generate Proforma" (Quotations
  // screen) carry the shipment ports straight into the new Proforma.
  ['quotations', 'port_of_loading', 'TEXT'],
  ['quotations', 'port_of_discharge', 'TEXT'],
  // See the CREATE TABLE comment above — freight charged to the client on
  // CIF deals, shown on the docs and counted as revenue in the profit report.
  ['quotations', 'freight_value', "TEXT DEFAULT ''"],
  ['quotations', 'acquisition_company', "TEXT DEFAULT ''"],
  // See the CREATE TABLE comment above — supplier questionnaire builder.
  ['quotations', 'questionnaire', 'TEXT'],
  ['orders', 'freight_value', "TEXT DEFAULT ''"],
  // See the CREATE TABLE comment above — the client's own color reference,
  // printed under Color on the sales PDFs.
  ['products', 'client_color_code', "TEXT DEFAULT ''"],
  ['products', 'name_zh', "TEXT DEFAULT ''"],
  ['products', 'color_zh', "TEXT DEFAULT ''"],
  // Stamped by the PATCH /api/orders/:id/status route the moment status
  // becomes 'Completed' (cleared back to NULL if it's ever moved off
  // Completed again) — the real-profit calculation (computeOrderProfitability
  // in server.js) uses THIS date's exchange rate to convert each cost into
  // the order's currency, not whatever day the report happens to be run,
  // since the deal's actual currency exposure was locked in when it closed.
  ['orders', 'completed_at', 'TEXT'],
  ['supplier_contracts', 'items_json', 'TEXT'],
  ['financial_suppliers', 'contract_id', 'INTEGER'],
  ['financial_suppliers', 'items_json', 'TEXT'],
  ['suppliers', 'beneficiary_name', 'TEXT'],
  // Structured address fields — previously address/address2 were the only
  // fields, forcing everything (street, number, city, state, zip...) into
  // two freeform lines. Both clients and suppliers get the same breakdown.
  ['suppliers', 'address_number', 'TEXT'],
  ['suppliers', 'neighborhood', 'TEXT'],
  ['suppliers', 'city', 'TEXT'],
  ['suppliers', 'state', 'TEXT'],
  ['suppliers', 'zip_code', 'TEXT'],
  ['suppliers', 'country', 'TEXT'],
  ['clients', 'address_number', 'TEXT'],
  ['clients', 'neighborhood', 'TEXT'],
  ['clients', 'city', 'TEXT'],
  ['clients', 'state', 'TEXT'],
  ['clients', 'zip_code', 'TEXT'],
  ['clients', 'country', 'TEXT'],
  ['suppliers', 'bank_name', 'TEXT'],
  ['suppliers', 'bank_branch', 'TEXT'],
  ['suppliers', 'account_number', 'TEXT'],
  ['suppliers', 'swift_code', 'TEXT'],
  ['clients', 'tax_id', 'TEXT'],
  ['financial_suppliers', 'payer', 'TEXT'],
  ['financial_suppliers', 'payment_method', "TEXT DEFAULT '网银汇款 Online bank payment'"],
  ['financial_suppliers', 'applicant', 'TEXT'],
  ['financial_suppliers', 'approved_by', 'TEXT'],
  ['proformas', 'acquisition_company', "TEXT DEFAULT ''"],
  ['proformas', 'incoterm', 'TEXT'],
  ['proformas', 'way_of_shipment', "TEXT DEFAULT 'By Sea'"],
  ['proformas', 'port_of_loading', 'TEXT'],
  ['proformas', 'port_of_discharge', 'TEXT'],
  ['proformas', 'freight_value', "TEXT DEFAULT ''"],
  ['proformas', 'supplier', 'TEXT'],
  // Payment terms + production/delivery day counts, entered on the Proforma
  // (before an Order necessarily exists) so they can be pulled straight into
  // the Order when it's generated, and used correctly on the Proforma PDF
  // instead of the previous hardcoded 28/33-day fallback.
  ['proformas', 'payment_terms', 'TEXT'],
  ['proformas', 'production_days', 'INTEGER'],
  ['proformas', 'delivery_days', 'INTEGER'],
  // Proformas can now be created directly (not only generated from a
  // Quotation), so they need their own items snapshot — same JSON-blob
  // pattern as quotations.items. When generated from a Quotation the items
  // are copied in at creation time; from then on they're independently
  // editable, same as Order items already are.
  ['proformas', 'items', 'TEXT'],
  // Internal Ningbo -> Hong Kong "back-to-back" Proforma data — only ever
  // filled in when this Proforma's own acquisition_company is "HK": the
  // real document goes to the client under the HKAG entity, but since the
  // goods themselves are procured/exported through Ningbo, the client wants
  // a second, internal-only Proforma showing Ningbo as the seller and HKAG
  // as the buyer (their own transfer-pricing paperwork between the two
  // entities). Kept as its own set of fields on the SAME Proforma record
  // (not a separate Proforma row) since it's edited from a small popup
  // right next to the Acquisition Company field, not its own screen — see
  // the "Ningbo -> HKAG" button in ProformaForm and the
  // /api/proformas/:id/internal-pdf route in server.js, which is the only
  // place these get read.
  // ningbo_items mirrors the Proforma's own `items` shape exactly (same
  // product_id/quantity/category/etc.) but with unit_price/sale_per_meter/
  // total overwritten per item to whatever internal transfer price was set
  // in that popup — letting the PDF route reuse the exact same
  // normalizeSalesItem() pipeline as the real client-facing document.
  ['proformas', 'ningbo_way_of_shipment', "TEXT DEFAULT ''"],
  ['proformas', 'ningbo_incoterm', "TEXT DEFAULT ''"],
  ['proformas', 'ningbo_payment_terms', "TEXT DEFAULT ''"],
  ['proformas', 'ningbo_items', 'TEXT'],
  // Mirrors proformas.delivery_days on the Order, so Commercial Invoice PDFs
  // (which read from the Order, not the Proforma) also get a real value
  // instead of the hardcoded fallback.
  ['orders', 'delivery_days', 'INTEGER'],
  // How much of `amount` has actually been paid so far — only meaningful
  // when status is "Partial". Without this, marking a record "Partial" had
  // no way to move any of it from Pending into Paid on the Cash Flow summary
  // cards, since the totals only ever looked at the full row amount.
  ['financial_suppliers', 'paid_amount', 'REAL DEFAULT 0'],
  ['financial_clients', 'paid_amount', 'REAL DEFAULT 0'],
  // Rolled goods (Textile/DTF Film) — needed to compute an actual rolled
  // volume (cylinder: π × (diameter/2)² × length) for the Packing List's CBM,
  // instead of just splitting each container's flat capacity proportionally
  // by gross weight share, which doesn't reflect how differently two rolls
  // of the same weight but different diameters actually stack in a container.
  ['products', 'roll_diameter', 'REAL'],
  ['products', 'roll_diameter_unit', "TEXT DEFAULT 'cm'"],
  // Date cargo is actually loaded onto the container/vessel — distinct from
  // `date` (the packing list's own issue date) and from the Order's
  // shipment_date (when it departs), needed by the Shipment report.
  ['packing_lists', 'loading_date', 'TEXT'],
  // Chemical goods can be priced by the liter (drum volume, the original
  // behavior) or by the ton (gross weight) — some suppliers quote bulk
  // chemicals by weight instead of volume. 'liter' keeps existing records
  // reading the same as before; cost_per_ton/sale_per_ton mirror
  // cost_per_liter/sale_per_liter for products priced the other way.
  ['products', 'price_basis', "TEXT DEFAULT 'liter'"],
  ['products', 'cost_per_ton', 'REAL DEFAULT 0'],
  ['products', 'sale_per_ton', 'REAL DEFAULT 0'],
  // Informational VAT % shown next to a product's Margin % — not used in
  // any pricing calculation, just a reference note for whoever's pricing it.
  ['products', 'vat_pct', 'REAL'],
  // Per-item mirror of the above for order_items, so a Quotation/Order item
  // remembers which basis it was priced under even if the product's own
  // registration changes later.
  ['order_items', 'price_basis', 'TEXT'],
  ['order_items', 'sale_per_ton', 'REAL'],
  ['order_items', 'cost_per_ton', 'REAL'],
  // Audit trail: name of whoever last created/edited each record, now that
  // logins are per-person instead of one shared password. Stored as plain
  // text (the user's display name at the time of the edit) rather than a
  // foreign key, so it keeps reading correctly even if that person's
  // account is later renamed or removed.
  ['quotations', 'updated_by', 'TEXT'],
  ['proformas', 'updated_by', 'TEXT'],
  ['orders', 'updated_by', 'TEXT'],
  ['commercial_invoices', 'updated_by', 'TEXT'],
  // Same "Partial" tracking Supplier Flow/Swift HKAG already have —
  // paid_amount only matters when status is "Partial" (see the new PATCH
  // /api/commercial-invoices/:id/status route), full total is implied for
  // "Paid" and 0 otherwise.
  ['commercial_invoices', 'paid_amount', 'REAL DEFAULT 0'],
  ['commercial_invoices', 'paid_date', 'TEXT'],
  ['supplier_contracts', 'updated_by', 'TEXT'],
  ['supplier_contracts', 'acquisition_company', "TEXT DEFAULT 'NINGBO'"],
  ['inspections', 'updated_by', 'TEXT'],
  ['financial_suppliers', 'updated_by', 'TEXT'],
  ['financial_suppliers', 'due_date_2', 'TEXT'],
  // 'contract_id' below is a leftover column from an earlier design that
  // tied Swift HKAG to Supplier Contracts — kept (never dropped, SQLite
  // migrations here are additive-only) but no longer written to; Swift HKAG
  // ties to the Proforma's own "Generate Swift Transfer" button instead
  // (see 'proforma_id' and POST /api/proformas/:id/generate-swift).
  ['swift_transfers', 'contract_id', 'INTEGER'],
  ['swift_transfers', 'proforma_id', 'INTEGER'],
  ['swift_transfers', 'payment_schedule', "TEXT DEFAULT '100'"],
  ['swift_transfers', 'due_date', 'TEXT'],
  ['swift_transfers', 'due_date_2', 'TEXT'],
  ['swift_transfers', 'paid_amount', 'REAL DEFAULT 0'],
  ['financial_clients', 'updated_by', 'TEXT'],
  ['samples', 'updated_by', 'TEXT'],
  ['packing_lists', 'updated_by', 'TEXT'],
  ['products', 'updated_by', 'TEXT'],
  ['clients', 'updated_by', 'TEXT'],
  ['suppliers', 'updated_by', 'TEXT'],
  // Login lockout counters — see the users table's own CREATE TABLE comment.
  // Listed again here (in addition to that CREATE TABLE) so this also
  // lands correctly on a `users` table that already exists from an earlier
  // deploy, before these two columns existed.
  ['users', 'failed_attempts', 'INTEGER DEFAULT 0'],
  ['users', 'locked_until', 'TEXT'],
  // `weight` on a Chemical product registered in a drum/barrel is the
  // GROSS weight of one full package (drum + chemical inside) — what you'd
  // read off a scale. It's what Gross Weight totals and Total Weight
  // display (weightSpec) use. Deriving "how many drums for X tons ordered"
  // from that gross figure overcounts every drum by its own tare weight —
  // `net_weight` is the weight of the chemical alone in one package (same
  // unit as `weight_unit`), used only for that derivation.
  ['products', 'net_weight', 'TEXT'],
  // For products sold in a different unit than they're physically packed in
  // (e.g. LED lights sold per PAIR, packed 500 pairs to a cardboard BOX) —
  // `units_per_package` is how many sold-units make up one physical package,
  // and `package_weight` is that package's GROSS weight (box + contents,
  // same unit as weight_unit). Together they let Packing Lists derive real
  // box counts and Gross Weight from the ordered quantity, the same way
  // net_weight/weight already do for ton-priced Chemical drums — just
  // generalized to any category instead of being Chemical-only.
  ['products', 'units_per_package', 'REAL'],
  ['products', 'package_weight', 'TEXT'],
  // What's actually being counted/sold (Unit or Pair) — separate from
  // `unit` above, which for non-Chemical/Textile/DTF products is the
  // physical Package type (Boxes, Crates...), not the counting unit. Set on
  // the product so every order item for it defaults correctly instead of
  // relying on whoever's placing that specific order to remember to set it
  // right (the mistake that started this — an item shipped in boxes was
  // getting the box type printed as its Unit column instead of "Pair").
  ['products', 'selling_unit', 'TEXT'],
  // Freight forwarding info entered on the Packing List screen — purely
  // informational (never printed on the Packing List PDF itself), only
  // ever surfaced back on the Order's own report. freight_agent stores the
  // agent's company_name (same pattern as orders.supplier — a plain text
  // snapshot, not a foreign key, so it keeps reading correctly even if the
  // Freight Agent record is edited/deleted later).
  ['packing_lists', 'freight_agent', "TEXT DEFAULT ''"],
  ['packing_lists', 'agent_cost', 'REAL'],
  ['packing_lists', 'freight_cost', 'REAL'],
  ['packing_lists', 'loading_cost', 'REAL'],
  // Each of the three costs above can be quoted in a different currency
  // (e.g. the freight agent's fee in USD, a local loading fee in RMB) —
  // previously all three were silently assumed to be in one currency with
  // no way to say which. Defaults to USD (matching every other cost field
  // in the app) for rows saved before this existed.
  ['packing_lists', 'agent_currency', "TEXT DEFAULT 'USD'"],
  ['packing_lists', 'freight_currency', "TEXT DEFAULT 'USD'"],
  ['packing_lists', 'loading_currency', "TEXT DEFAULT 'USD'"],
  // Supporting files (loading photos, customs docs, etc.) — same JSON array
  // of { url, name } shape used by Inspections/Samples/Swift HKAG.
  ['packing_lists', 'media', 'TEXT'],
  // Which supplier a sample request went to, and when it's expected to be
  // ready — neither existed before, so Samples had no way to track either.
  ['samples', 'supplier', "TEXT DEFAULT ''"],
  ['samples', 'ready_date', 'TEXT'],
  // Trade name (English name used for Chinese suppliers) — shown in the
  // Suppliers list instead of Payment Terms/Bank, which cluttered the
  // overview and are already visible on the supplier's own Edit screen.
  ['suppliers', 'trade_name', "TEXT DEFAULT ''"],
  // Optional Consignee / Notify Party for a Proforma -- each just a client
  // company_name string, same lightweight pattern as the Proforma's own
  // `client` field (no FK, resolved by name lookup at PDF time via
  // findClientByName() in server.js). Both stay blank by default, in which
  // case the PDF keeps showing today's single combined "Importer /
  // Consignee / Notify Party" box (all three roles = the same client) --
  // filling either one in switches the PDF to separate labeled boxes.
  ['proformas', 'consignee', 'TEXT'],
  ['proformas', 'notify_party', 'TEXT'],
  // Lets the backend email a person directly instead of just displaying
  // their name — needed for the status-change notification feature (see
  // notifications.js). Existing rows land NULL here and get backfilled by
  // USER_EMAILS below, keyed by username so it's safe to run every boot.
  ['users', 'email', 'TEXT'],
  // Sequential 3-digit reference code (same "next number after the current
  // max" scheme as products.code), so a supplier can be referred to by a
  // short code instead of its full name — needed so the auto-registration
  // flow below (see resolveSupplierLink in server.js) can tell the user
  // "already registered as code 007" instead of just repeating the name
  // back at them. Existing rows get backfilled just below.
  ['suppliers', 'code', 'TEXT'],
  // Product's own "Supplier" field used to be pure free text with no link
  // back to the suppliers registry at all — a product could say "ABC
  // Textiles" and there was no way to tell whether that referred to an
  // already-registered supplier or just a name someone typed. This ties a
  // product to the actual supplier row once one's been resolved (created or
  // matched) for it, while the old `supplier` text column stays as-is for
  // every existing PDF/report/filter that already reads it directly.
  ['products', 'supplier_id', 'INTEGER'],
];

for (const [table, column, definition] of migrations) {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch (err) {
    if (!/duplicate column name/i.test(err.message)) {
      console.error(`Migration failed for ${table}.${column}:`, err.message);
    }
  }
}

// This index has to be created down here, after the migrations loop above,
// not up in the initial CREATE TABLE block. On a pre-existing Render disk
// the `notifications` table already existed (from before batch_id was
// added), so `CREATE TABLE IF NOT EXISTS` was a no-op there and batch_id
// only exists once the ALTER TABLE migration above has actually run —
// creating this index earlier, in the same db.exec() as the table
// definitions, crashed every boot with "no such column: batch_id" before
// the migration ever got a chance to run.
db.exec(`CREATE INDEX IF NOT EXISTS idx_notifications_batch ON notifications(batch_id);`);

// Creates the initial 9 logins from backend/seedUsers.js the first time
// this runs against an empty `users` table (i.e. right after this deploy
// goes live) — a no-op on every boot after that. See that file to fill in
// the actual names before deploying. Must run BEFORE the email backfill
// below, so a fresh/empty database gets seeded users first, then emails.
require('./seedUsers').seedInitialUsersIfEmpty(db);

// One-time-per-person backfill of each team member's real email address,
// used to send status-change notifications (see notifications.js). Keyed
// by username and only applied when the column is still empty, so it's
// safe to leave running on every boot -- it never overwrites an email
// someone later changes for themselves, and self-heals if a user row ever
// ends up with a blank one again.
const USER_EMAILS = {
  amber: 'amber@alliance-nb.com',
  gabriel: 'gabriel@alliance-nb.com',
  juliana: 'finance@allianceglobal-hk.com',
  keke: 'keke@alliance-nb.com',
  lucas: 'lucas@hkag.co',
  martiello: 'martiello@alliance-nb.com',
  max: 'documents@alliance-nb.com',
  wang: 'wang@alliance-nb.com',
  yukin: 'yukin@alliance-nb.com',
};
for (const [username, email] of Object.entries(USER_EMAILS)) {
  db.prepare(`UPDATE users SET email = ? WHERE username = ? AND (email IS NULL OR email = '')`).run(email, username);
}

// One-time backfill assigning a sequential code to every supplier that
// doesn't have one yet (every supplier registered before this existed) —
// oldest first, so the numbering reads in the order suppliers were actually
// added, same reasoning as the Product Code auto-generator on the frontend.
// Safe on every boot: only rows with a NULL/blank code get touched, and the
// numbering always continues after whatever's already the highest assigned
// code, so it never collides with one a later Product-save auto-registers.
{
  const needsCode = db.prepare(`
    SELECT id FROM suppliers WHERE code IS NULL OR code = '' ORDER BY id ASC
  `).all();
  if (needsCode.length) {
    const maxRow = db.prepare(`SELECT code FROM suppliers WHERE code GLOB '[0-9]*'`).all();
    let next = maxRow.reduce((max, r) => Math.max(max, parseInt(r.code, 10) || 0), 0) + 1;
    const setCode = db.prepare(`UPDATE suppliers SET code = ? WHERE id = ?`);
    for (const s of needsCode) {
      setCode.run(String(next).padStart(3, '0'), s.id);
      next += 1;
    }
  }
}

// One-time backfill for orders already sitting at status='Completed' from
// before completed_at existed — there's no way to recover the actual date
// each one was marked Completed, so this fills in the closest real date
// already on the order (arrival_date, since goods having arrived is usually
// what prompted marking it Completed in the first place) as a best-effort
// stand-in, falling back to updated_at when even that's blank. Only ever
// touches rows where completed_at is still NULL, so it never overwrites the
// real value the status-change route stamps for every order completed after
// this shipped.
db.prepare(`
  UPDATE orders SET completed_at = COALESCE(NULLIF(arrival_date, ''), updated_at)
  WHERE status = 'Completed' AND (completed_at IS NULL OR completed_at = '')
`).run();

// Backfill for Name/Color on products registered before the frontend
// started forcing upper-case on those two fields (see ProductForm). Done in
// JS rather than SQLite's own UPPER() — SQLite only upper-cases plain ASCII
// out of the box, so an accented name like "algodão" would come back
// "ALGODãO" instead of "ALGODÃO"; JS's toUpperCase() handles that correctly
// and matches exactly what the frontend now does on every keystroke there.
// Safe to run on every boot: only rows that aren't already fully upper-case
// get touched, so this isn't rewriting the whole table on every restart.
{
  const productsToFix = db.prepare(`
    SELECT id, name, color FROM products
    WHERE (name IS NOT NULL AND name != UPPER(name))
       OR (color IS NOT NULL AND color != UPPER(color))
  `).all();
  const fixProduct = db.prepare(`UPDATE products SET name = ?, color = ? WHERE id = ?`);
  for (const p of productsToFix) {
    fixProduct.run(
      p.name != null ? p.name.toUpperCase() : p.name,
      p.color != null ? p.color.toUpperCase() : p.color,
      p.id
    );
  }
}

// One-time cleanup for status/category values that got saved in Chinese
// before the shared Select component's language-desync bug was fixed —
// every <option> without an explicit value="" prop (most of them, across
// every status/category dropdown in the app) used to save the TRANSLATED
// display text as the record's actual value instead of the real English
// one, whenever that dropdown was changed from the Chinese UI. That made
// the record look different depending on which language the next person
// happened to view it in, and broke exact-string checks elsewhere (isDone
// filters, status-change emails, etc). Safe to run on every boot: each
// UPDATE only ever matches rows still holding one of these exact known
// Chinese strings, so it's a no-op once a table's been cleaned once.
const ZH_ENUM_FIXES = {
  orders: { status: { '待处理': 'Pending', '生产中': 'In Production', '验货': 'Inspection', '发货': 'Shipment', '已完成': 'Completed' } },
  quotations: { status: { '待处理': 'Pending', '已发送': 'Sent', '已收到': 'Received', '已接受': 'Accepted', '已拒绝': 'Rejected' } },
  proformas: { status: { '草稿': 'Draft', '已发送': 'Sent', '已接受': 'Accepted', '已拒绝': 'Rejected' } },
  commercial_invoices: { status: { '待处理': 'Pending' } },
  supplier_contracts: { status: { '草稿': 'Draft', '已签署': 'Signed', '生效中': 'In Force', '已完成': 'Completed', '已取消': 'Cancelled' } },
  inspections: { result: { '待处理': 'Pending', '已批准': 'Approved', '已拒绝': 'Rejected', '有条件': 'Conditional' } },
  samples: { status: { '申请日期': 'Requested', '生产中': 'In Production', '已发送': 'Sent', '已收到反馈': 'Feedback Received', '已批准': 'Approved' } },
  financial_suppliers: { status: { '待处理': 'Pending', '部分': 'Partial', '逾期': 'Overdue' } },
  products: { category: { '纺织品': 'Textile', '机械': 'Machine', 'DTF 膜': 'DTF Film', '化工品': 'Chemical', '配件': 'Accessory', '包装': 'Packaging', '其他': 'Other' } },
};
for (const [table, columns] of Object.entries(ZH_ENUM_FIXES)) {
  for (const [column, mapping] of Object.entries(columns)) {
    for (const [zh, en] of Object.entries(mapping)) {
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(en, zh);
    }
  }
}

// One-time correction for supplier_contracts saved with the ORDER's sale
// value/currency (what the client pays) instead of the actual cost side of
// the deal (what's owed to the factory) — a single-supplier order used to
// copy order.value/order.currency straight onto its Contract instead of
// summing each item's own cost_price/cost_currency, the same calculation
// the multi-supplier branch already did correctly (see generateContract on
// the frontend). Recomputed here from each contract's own items_json
// snapshot — already a full copy of the order's items at the moment the
// contract was generated — so this doesn't need to touch/trust the parent
// order at all, and correctly leaves alone any contract that was already
// generated via the (already-correct) multi-supplier path.
{
  const contractsToFix = db.prepare(`SELECT id, total, currency, items_json FROM supplier_contracts WHERE items_json IS NOT NULL AND items_json != ''`).all();
  const fixContract = db.prepare(`UPDATE supplier_contracts SET total = ?, currency = ? WHERE id = ?`);
  for (const c of contractsToFix) {
    let items;
    try { items = JSON.parse(c.items_json); } catch { continue; }
    if (!Array.isArray(items) || items.length === 0) continue;
    const total = items.reduce((sum, i) => sum + ((parseFloat(i.cost_price) || parseFloat(i.unit_price) || 0) * (parseFloat(i.quantity) || 0)), 0);
    const currency = items[0]?.cost_currency || items[0]?.currency || c.currency || 'USD';
    // Only touch rows where the correct figure actually differs — leaves
    // already-correct contracts (and their updated_at-style audit trail)
    // untouched instead of rewriting every row on every boot.
    if (Math.abs(total - (parseFloat(c.total) || 0)) > 0.01 || currency !== c.currency) {
      fixContract.run(total, currency, c.id);
    }
  }
}

// Follow-up to the supplier_contracts fix above — a Supplier Payment
// created from a Contract is meant to be a straight copy of that Contract's
// amount/currency (see the "New Supplier Payment" creation call right after
// `api('/contracts', 'POST', ...)` on the frontend), so any Payment that
// inherited the old wrong USD figure needs the same correction applied to
// it, or it'd keep showing the sale-side amount even after its own Contract
// was fixed. Skips anything already Paid — a settled payment's real-world
// amount shouldn't be rewritten after the fact, even if it was computed
// wrong at the time.
{
  const paymentsToFix = db.prepare(`
    SELECT fs.id, fs.amount, fs.currency, sc.total AS contract_total, sc.currency AS contract_currency
    FROM financial_suppliers fs
    JOIN supplier_contracts sc ON sc.id = fs.contract_id
    WHERE fs.status != 'Paid'
  `).all();
  const fixPayment = db.prepare(`UPDATE financial_suppliers SET amount = ?, currency = ? WHERE id = ?`);
  for (const p of paymentsToFix) {
    const contractTotal = parseFloat(p.contract_total) || 0;
    if (Math.abs(contractTotal - (parseFloat(p.amount) || 0)) > 0.01 || p.contract_currency !== p.currency) {
      fixPayment.run(contractTotal, p.contract_currency, p.id);
    }
  }
}

// "Pallet - America" / "Pallet - Europe" were merged into a single "Pallet"
// package option — rename every product (and Chemical order item, which
// reuses the same package list in its `unit` column) still carrying one of the
// old values, so the dropdown doesn't show a blank for them. No-op once done.
db.prepare(`UPDATE products SET unit = 'Pallet' WHERE unit IN ('Pallet - America', 'Pallet - Europe')`).run();
db.prepare(`UPDATE order_items SET unit = 'Pallet' WHERE unit IN ('Pallet - America', 'Pallet - Europe')`).run();

// Backfill for Packing Lists generated before the Packages column started
// showing each item's physical package type (see buildPackingListDraft on
// the frontend and pdf/packingList.js's Packages cell) — those already have
// items_json with no `packageType` field at all, which regenerating the
// whole Packing List would fix but at the cost of losing anything manually
// edited on it since (CBM adjustments, media attachments...). Sets just that
// one new field on each affected item in place instead, pulling from that
// item's own product (by product_id) the same way buildPackingListDraft
// itself now does. Deliberately a SEPARATE field from the item's existing
// `unit` — that one is still read elsewhere as the Sold By label (e.g.
// "9000 Pair") and, for Textile/DTF, as the Rolls-vs-Meters toggle, so it
// must never be overwritten here.
//
// Always the Product's own registered Package field, per Lucas ("tem que
// ser sempre o tipo de package escolhido") — never the order item's own
// `unit`, which means something else entirely depending on category (Sold
// By for most, the Rolls-vs-Meters toggle for Textile/DTF) even where it
// happens to reuse the same option list (Chemical).
// Safe on every boot: a row that already has the right packageType is a
// no-op, so this isn't rewriting every Packing List on every restart.
{
  const listsToCheck = db.prepare(`SELECT id, items_json FROM packing_lists WHERE items_json IS NOT NULL AND items_json != ''`).all();
  const fixList = db.prepare(`UPDATE packing_lists SET items_json = ? WHERE id = ?`);
  const isRealUnit = v => !!v && v !== 'unit';
  for (const list of listsToCheck) {
    let items;
    try { items = JSON.parse(list.items_json); } catch { continue; }
    if (!Array.isArray(items) || items.length === 0) continue;
    let changed = false;
    for (const item of items) {
      if (!item.product_id) continue;
      const product = db.prepare('SELECT unit FROM products WHERE id = ?').get(item.product_id);
      const nextType = (product && isRealUnit(product.unit)) ? product.unit : '';
      if (nextType && item.packageType !== nextType) {
        item.packageType = nextType;
        changed = true;
      }
    }
    if (changed) fixList.run(JSON.stringify(items), list.id);
  }
}

module.exports = db;
