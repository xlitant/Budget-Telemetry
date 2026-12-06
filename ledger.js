// ============================================================
// Ledger — imported expense records (LLM JSON exports, schema v1.0.0).
// Plain JS (no JSX) so tests/ledger-tests.html can load it without the app.
// All money is signed integer CAD cents ("minor"); dollars only at display.
// See import-spec/IMPORT_CONTRACT.md for the rules implemented here.
// Nothing in this file contains or transmits financial data.
// ============================================================
(function (root) {
  "use strict";

  const SCHEMA_VERSION = "1.0.0";
  const TAXONOMY_VERSION = "1.0.0";

  // ---- Taxonomy (import-spec/categories.json v1.0.0) ----
  const GROUPS = [
    { id: "food_drink", label: "Food & drink", expense_type: "personal", categories: [
      ["groceries", "Groceries & supermarkets"],
      ["restaurants_takeaway", "Restaurants & takeaway"],
      ["cafes_bakeries", "Cafés & bakeries"],
      ["pubs_bars", "Pubs & bars"],
      ["alcohol_retail", "Alcohol (LCBO)"],
    ] },
    { id: "shopping", label: "Shopping", expense_type: "personal", categories: [
      ["clothing_accessories", "Clothing & accessories"],
      ["household_shopping", "Household shopping"],
      ["misc_retail_convenience", "Misc retail & convenience"],
    ] },
    { id: "transport", label: "Transport", expense_type: "personal", categories: [
      ["public_transport_parking", "Public transport & parking"],
      ["vehicle_expenses", "Vehicle expenses"],
    ] },
    { id: "lifestyle_leisure", label: "Lifestyle & leisure", expense_type: "personal", categories: [
      ["entertainment_hobbies", "Entertainment & hobbies"],
      ["lottery_gambling", "Lottery & gambling"],
      ["entertainment_subscriptions", "Entertainment subscriptions"],
      ["software_subscriptions", "Software subscriptions"],
    ] },
    { id: "health_wellbeing", label: "Health & wellbeing", expense_type: "personal", categories: [
      ["healthcare_pharmacy", "Healthcare & pharmacy"],
      ["fitness_supplements", "Fitness & supplements"],
    ] },
    { id: "general_living", label: "General living", expense_type: "personal", categories: [
      ["rent_housing", "Rent & housing"],
      ["utilities", "Utilities"],
      ["phone_internet", "Phone & internet"],
      ["office_postage", "Office & postage"],
      ["travel_holidays", "Travel & holidays"],
      ["personal_insurance", "Personal insurance"],
    ] },
    { id: "business", label: "Business", expense_type: "business", categories: [
      ["professional_insurance", "Professional insurance"],
      ["professional_memberships_licensing", "Memberships & licensing"],
      ["business_software", "Business software"],
      ["other_business", "Other business"],
    ] },
  ];
  const CATEGORIES = [];
  const CATEGORY = {};
  const GROUP = {};
  for (const g of GROUPS) {
    GROUP[g.id] = { id: g.id, label: g.label, expense_type: g.expense_type };
    for (const [id, label] of g.categories) {
      const c = { id, label, group_id: g.id, expense_type: g.expense_type };
      CATEGORIES.push(c);
      CATEGORY[id] = c;
    }
  }

  const TX_TYPES = ["purchase", "refund", "card_payment", "transfer", "income", "investment", "cash_withdrawal", "reward_credit", "other_non_spending", "unknown"];
  const SPEND_TYPES = ["purchase", "refund"];
  const isSpend = (t) => t === "purchase" || t === "refund";
  const TX_TYPE_LABEL = {
    purchase: "Purchase", refund: "Refund", card_payment: "Card payment", transfer: "Transfer", income: "Income",
    investment: "Investment", cash_withdrawal: "Cash withdrawal", reward_credit: "Reward credit",
    other_non_spending: "Other (non-spending)", unknown: "Unknown",
  };
  const SUMMARY_FIELDS = [
    "row_count", "posted_purchase_minor", "posted_refund_minor", "posted_personal_minor", "posted_business_minor",
    "posted_unallocated_minor", "posted_net_expense_minor", "pending_net_expense_minor", "non_spending_net_minor",
    "review_count", "reconciliation_difference_minor",
  ];
  const TX_FIELDS = [
    "transaction_id", "fingerprint", "occurrence", "account_id", "transaction_date", "date_basis", "posting_date",
    "raw_description", "merchant", "amount_minor", "currency", "transaction_type", "status", "category_id", "group_id",
    "expense_type", "classification_confidence", "review_required", "notes", "source_refs", "bank_transaction_id",
  ];

  // ---- Small helpers ----
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isStr = (v) => typeof v === "string";
  const isInt = (v) => typeof v === "number" && Number.isInteger(v);
  function isISODate(s) {
    if (!isStr(s) || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  const isDateOrNull = (v) => v === null || isISODate(v);
  const monthOf = (iso) => iso.slice(0, 7);
  let idCounter = 0;
  const newUid = () => `x_${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  // Same normalisation as the contract: uppercase, collapse whitespace, trim.
  const normalizeDescription = (s) => String(s).toUpperCase().split(/\s+/).filter(Boolean).join(" ");

  async function sha256Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await root.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // JSON.stringify of this array matches Python's json.dumps(ensure_ascii=False, separators=(',', ':')).
  function fingerprint(t) {
    return sha256Hex(JSON.stringify([t.account_id, t.transaction_date, normalizeDescription(t.raw_description), t.amount_minor, t.currency, t.transaction_type]));
  }

  // ---- Reconciliation (port of validate_export.py summarize) ----
  function summarize(rows) {
    const o = {};
    for (const f of SUMMARY_FIELDS) o[f] = 0;
    o.row_count = rows.length;
    let total = 0;
    for (const r of rows) {
      const a = r.amount_minor;
      total += a;
      if (r.review_required) o.review_count++;
      if (!isSpend(r.transaction_type)) {
        o.non_spending_net_minor += a;
        continue;
      }
      if (r.status === "pending") {
        o.pending_net_expense_minor += a;
        continue;
      }
      if (r.transaction_type === "purchase") o.posted_purchase_minor += a;
      else o.posted_refund_minor += a;
      o.posted_net_expense_minor += a;
      if (r.expense_type === "personal") o.posted_personal_minor += a;
      else if (r.expense_type === "business") o.posted_business_minor += a;
      else o.posted_unallocated_minor += a;
    }
    o.reconciliation_difference_minor = total - o.posted_net_expense_minor - o.pending_net_expense_minor - o.non_spending_net_minor;
    return o;
  }

  function sameSummary(a, b) {
    if (!isObj(a) || !isObj(b)) return false;
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
  }
  function diffSummary(label, claimed, actual, errors) {
    if (!isObj(claimed)) return errors.push(`${label}: missing`);
    for (const f of SUMMARY_FIELDS) {
      if (claimed[f] !== actual[f]) errors.push(`${label}.${f}: export says ${claimed[f]}, rows add up to ${actual[f]}`);
    }
  }

  // ---- Validation (transaction_schema.json + validate_export.py) ----
  function checkKeys(obj, required, label, errors) {
    if (!isObj(obj)) {
      errors.push(`${label}: must be an object`);
      return false;
    }
    for (const k of required) if (!(k in obj)) errors.push(`${label}: missing "${k}"`);
    for (const k of Object.keys(obj)) if (!required.includes(k)) errors.push(`${label}: unexpected field "${k}"`);
    return true;
  }
  function checkSummaryShape(s, label, errors) {
    if (!checkKeys(s, SUMMARY_FIELDS, label, errors)) return;
    for (const f of SUMMARY_FIELDS) if (!isInt(s[f])) errors.push(`${label}.${f}: must be an integer`);
    for (const f of ["row_count", "posted_purchase_minor", "review_count"]) if (isInt(s[f]) && s[f] < 0) errors.push(`${label}.${f}: must be ≥ 0`);
  }

  function checkTransactionShape(t, i, errors) {
    const L = `transactions[${i}]`;
    if (!checkKeys(t, TX_FIELDS, L, errors)) return false;
    const before = errors.length;
    const need = (ok, msg) => ok || errors.push(`${L} (${t.raw_description ?? "?"}): ${msg}`);
    need(isStr(t.transaction_id) && /^txn_[a-f0-9]{64}_[1-9][0-9]*$/.test(t.transaction_id), "bad transaction_id");
    need(isStr(t.fingerprint) && /^[a-f0-9]{64}$/.test(t.fingerprint), "bad fingerprint");
    need(isInt(t.occurrence) && t.occurrence >= 1, "occurrence must be an integer ≥ 1");
    need(isStr(t.account_id), "account_id must be text");
    need(isISODate(t.transaction_date), "transaction_date must be YYYY-MM-DD");
    need(["transaction_date", "posting_date_fallback", "statement_date_unspecified"].includes(t.date_basis), "bad date_basis");
    need(isDateOrNull(t.posting_date), "posting_date must be a date or null");
    need(isStr(t.raw_description), "raw_description must be text");
    need(isStr(t.merchant), "merchant must be text");
    need(isInt(t.amount_minor), "amount_minor must be integer cents");
    need(t.currency === "CAD", "currency must be CAD");
    need(TX_TYPES.includes(t.transaction_type), "bad transaction_type");
    need(t.status === "posted" || t.status === "pending", "status must be posted or pending");
    need(t.category_id === null || !!CATEGORY[t.category_id], `unknown category_id "${t.category_id}"`);
    need(t.group_id === null || !!GROUP[t.group_id], `unknown group_id "${t.group_id}"`);
    need(["personal", "business", "unknown", "not_applicable"].includes(t.expense_type), "bad expense_type");
    need(["high", "medium", "low", "not_applicable"].includes(t.classification_confidence), "bad classification_confidence");
    need(typeof t.review_required === "boolean", "review_required must be true/false");
    need(t.notes === null || isStr(t.notes), "notes must be text or null");
    need(t.bank_transaction_id === null || isStr(t.bank_transaction_id), "bank_transaction_id must be text or null");
    if (need(Array.isArray(t.source_refs) && t.source_refs.length >= 1, "source_refs must be a non-empty list")) {
      t.source_refs.forEach((ref, j) => {
        if (!checkKeys(ref, ["source_id", "row", "page"], `${L}.source_refs[${j}]`, errors)) return;
        need(isStr(ref.source_id), "source_refs.source_id must be text");
        need(isInt(ref.row) && ref.row >= 1, "source_refs.row must be an integer ≥ 1");
        need(ref.page === null || (isInt(ref.page) && ref.page >= 1), "source_refs.page must be an integer ≥ 1 or null");
      });
    }
    // Conditional rules (schema allOf)
    if (t.transaction_type === "purchase") {
      need(t.amount_minor >= 0, "a purchase must have a positive amount");
      need(["personal", "business", "unknown"].includes(t.expense_type), "a purchase needs personal/business/unknown");
    }
    if (t.transaction_type === "refund") {
      need(t.amount_minor <= 0, "a refund must have a negative amount");
      need(["personal", "business", "unknown"].includes(t.expense_type), "a refund needs personal/business/unknown");
    }
    if (TX_TYPES.includes(t.transaction_type) && !isSpend(t.transaction_type)) {
      need(t.category_id === null && t.group_id === null && t.expense_type === "not_applicable", "non-spending rows must have no category and expense_type not_applicable");
    }
    if (isSpend(t.transaction_type) && t.category_id === null) {
      need(t.group_id === null && t.review_required === true, "an uncategorised purchase/refund needs group null and review_required true");
    }
    if (t.transaction_type === "unknown") need(t.review_required === true, "unknown rows must be flagged for review");
    if (t.category_id && CATEGORY[t.category_id]) {
      const c = CATEGORY[t.category_id];
      need(t.group_id === c.group_id && t.expense_type === c.expense_type, `category ${t.category_id} must be in group ${c.group_id} (${c.expense_type})`);
    }
    return errors.length === before;
  }

  // Returns { ok, errors, warnings, unknownRows }. Async because fingerprints use SHA-256.
  async function validateExport(data) {
    const errors = [];
    const warnings = [];
    const ROOT = ["schema_version", "taxonomy_version", "mapping_version", "export_id", "base_currency", "export_mode", "period", "accounts", "sources", "transactions", "reconciliation"];
    if (!checkKeys(data, ROOT, "file", errors)) return { ok: false, errors, warnings, unknownRows: [] };
    if (data.schema_version !== SCHEMA_VERSION) errors.push(`Unsupported schema_version "${data.schema_version}" (this app reads ${SCHEMA_VERSION}).`);
    if (data.taxonomy_version !== TAXONOMY_VERSION) errors.push(`Unsupported taxonomy_version "${data.taxonomy_version}" (this app reads ${TAXONOMY_VERSION}).`);
    if (!isStr(data.mapping_version)) errors.push("mapping_version must be text");
    if (!isStr(data.export_id)) errors.push("export_id must be text");
    if (data.base_currency !== "CAD") errors.push("base_currency must be CAD");
    if (data.export_mode !== "incremental") errors.push("export_mode must be incremental");
    if (checkKeys(data.period, ["start", "end"], "period", errors)) {
      if (!isISODate(data.period.start) || !isISODate(data.period.end)) errors.push("period dates must be YYYY-MM-DD");
      else if (data.period.start > data.period.end) errors.push("period start is after end");
    }
    if (!Array.isArray(data.accounts)) errors.push("accounts must be a list");
    if (!Array.isArray(data.sources)) errors.push("sources must be a list");
    if (!Array.isArray(data.transactions)) errors.push("transactions must be a list");
    if (errors.length) return { ok: false, errors, warnings, unknownRows: [] };

    const accounts = new Set();
    data.accounts.forEach((a, i) => {
      if (!checkKeys(a, ["id", "label", "type", "currency"], `accounts[${i}]`, errors)) return;
      if (!isStr(a.id) || !isStr(a.label)) errors.push(`accounts[${i}]: id and label must be text`);
      if (!["credit_card", "chequing", "savings", "cash", "other"].includes(a.type)) errors.push(`accounts[${i}]: bad type`);
      if (a.currency !== "CAD") errors.push(`accounts[${i}]: currency must be CAD`);
      if (accounts.has(a.id)) errors.push(`Duplicate account id ${a.id}`);
      accounts.add(a.id);
    });
    const sources = new Map();
    data.sources.forEach((s, i) => {
      if (!checkKeys(s, ["id", "account_id", "kind", "label", "first_date", "last_date", "coverage_notes"], `sources[${i}]`, errors)) return;
      if (!isStr(s.id) || !isStr(s.label) || !isStr(s.coverage_notes)) errors.push(`sources[${i}]: id, label and coverage_notes must be text`);
      if (!["pasted_text", "pdf", "csv", "xlsx", "image", "other"].includes(s.kind)) errors.push(`sources[${i}]: bad kind`);
      if (!isDateOrNull(s.first_date) || !isDateOrNull(s.last_date)) errors.push(`sources[${i}]: first/last date must be a date or null`);
      if (!accounts.has(s.account_id)) errors.push(`sources[${i}]: unknown account ${s.account_id}`);
      if (sources.has(s.id)) errors.push(`Duplicate source id ${s.id}`);
      sources.set(s.id, s);
    });

    const ids = new Set();
    const bankIds = new Set();
    const refs = new Set();
    const shapeOk = [];
    data.transactions.forEach((t, i) => {
      const ok = checkTransactionShape(t, i, errors);
      shapeOk.push(ok);
      if (!ok) return;
      const L = `transactions[${i}] (${t.raw_description})`;
      if (ids.has(t.transaction_id)) errors.push(`${L}: duplicate transaction_id`);
      ids.add(t.transaction_id);
      if (!accounts.has(t.account_id)) errors.push(`${L}: unknown account ${t.account_id}`);
      if (t.transaction_date < data.period.start || t.transaction_date > data.period.end) errors.push(`${L}: date ${t.transaction_date} is outside the export period`);
      if (t.bank_transaction_id !== null) {
        const k = `${t.account_id}|${t.bank_transaction_id}`;
        if (bankIds.has(k)) errors.push(`${L}: repeated bank_transaction_id`);
        bankIds.add(k);
      }
      for (const ref of t.source_refs) {
        const s = sources.get(ref.source_id);
        if (!s || s.account_id !== t.account_id) errors.push(`${L}: source_ref ${ref.source_id} is not a source for ${t.account_id}`);
        const k = `${ref.source_id}|${ref.row}|${ref.page}`;
        if (refs.has(k)) errors.push(`${L}: source row ${ref.source_id} #${ref.row} is used twice`);
        refs.add(k);
      }
    });
    if (errors.length) return { ok: false, errors: errors.slice(0, 60), warnings, unknownRows: [] };

    // Fingerprints and IDs — recomputed, never trusted.
    const fps = await Promise.all(data.transactions.map(fingerprint));
    data.transactions.forEach((t, i) => {
      if (fps[i] !== t.fingerprint || t.transaction_id !== `txn_${fps[i]}_${t.occurrence}`) {
        errors.push(`transactions[${i}] (${t.raw_description}): fingerprint/ID doesn't match its date, description, amount and type — the row was edited or the ID was guessed`);
      }
    });

    // Reconciliation — recomputed from the rows and compared exactly.
    const rec = data.reconciliation;
    if (checkKeys(rec, ["overall", "by_month", "by_source", "duplicate_rows_omitted", "coverage_notes"], "reconciliation", errors)) {
      checkSummaryShape(rec.overall, "reconciliation.overall", errors);
      if (!isInt(rec.duplicate_rows_omitted) || rec.duplicate_rows_omitted < 0) errors.push("reconciliation.duplicate_rows_omitted must be an integer ≥ 0");
      if (!Array.isArray(rec.coverage_notes) || !rec.coverage_notes.every(isStr)) errors.push("reconciliation.coverage_notes must be a list of text");
      const rows = data.transactions;
      diffSummary("reconciliation.overall", rec.overall, summarize(rows), errors);
      if (isObj(rec.by_month)) {
        const months = [...new Set(rows.map((r) => monthOf(r.transaction_date)))].sort();
        const claimed = Object.keys(rec.by_month).sort();
        if (claimed.join() !== months.join()) errors.push(`reconciliation.by_month covers ${claimed.join(", ") || "nothing"} but rows are in ${months.join(", ")}`);
        for (const m of months) {
          if (rec.by_month[m]) {
            checkSummaryShape(rec.by_month[m], `reconciliation.by_month.${m}`, errors);
            diffSummary(`reconciliation.by_month.${m}`, rec.by_month[m], summarize(rows.filter((r) => monthOf(r.transaction_date) === m)), errors);
          }
        }
      } else errors.push("reconciliation.by_month must be an object");
      if (isObj(rec.by_source)) {
        const claimed = Object.keys(rec.by_source).sort();
        const all = [...sources.keys()].sort();
        if (claimed.join() !== all.join()) errors.push(`reconciliation.by_source lists ${claimed.join(", ")} but sources are ${all.join(", ")}`);
        for (const s of all) {
          if (rec.by_source[s]) {
            checkSummaryShape(rec.by_source[s], `reconciliation.by_source.${s}`, errors);
            diffSummary(`reconciliation.by_source.${s}`, rec.by_source[s], summarize(rows.filter((r) => r.source_refs[0].source_id === s)), errors);
          }
        }
      } else errors.push("reconciliation.by_source must be an object");
    }

    const unknownRows = data.transactions.filter((t) => t.transaction_type === "unknown");
    if (unknownRows.length) {
      errors.push(`${unknownRows.length} row${unknownRows.length === 1 ? " has" : "s have"} transaction_type "unknown". Resolve ${unknownRows.length === 1 ? "it" : "them"} in the import chat and re-export — unknown rows can't be committed.`);
    }
    if (rec && rec.overall && rec.overall.review_count) warnings.push(`${rec.overall.review_count} row(s) are flagged for review; they'll appear in the review bucket.`);
    return { ok: errors.length === 0, errors: errors.slice(0, 60), warnings, unknownRows };
  }

  // ---- Ledger model ----
  // ledger = { accounts: {id: {...}}, batches: [...], rows: [...] }
  // row = export fields + { uid, txnId, sourceRefs[{batchId,...}], linkedIds, override, proposed, history }
  const emptyLedger = () => ({ accounts: {}, batches: [], rows: [] });

  const IMPORT_FIELDS = ["transaction_date", "posting_date", "date_basis", "raw_description", "merchant", "amount_minor", "transaction_type", "status", "classification_confidence", "notes"];
  const CATEGORY_FIELDS = ["category_id", "group_id", "expense_type"];

  function normalizeLedger(d) {
    const l = emptyLedger();
    if (!isObj(d)) return l;
    if (isObj(d.accounts)) for (const [k, a] of Object.entries(d.accounts)) if (isObj(a)) l.accounts[k] = a;
    if (Array.isArray(d.batches)) l.batches = d.batches.filter(isObj);
    if (Array.isArray(d.rows)) {
      l.rows = d.rows
        .filter((r) => isObj(r) && isStr(r.uid) && isStr(r.account_id) && isISODate(r.transaction_date) && isInt(r.amount_minor) && TX_TYPES.includes(r.transaction_type))
        .map((r) => ({
          ...r,
          sourceRefs: Array.isArray(r.sourceRefs) ? r.sourceRefs : [],
          linkedIds: Array.isArray(r.linkedIds) ? r.linkedIds : [],
          override: isObj(r.override) ? r.override : null,
          proposed: isObj(r.proposed) ? r.proposed : null,
          history: Array.isArray(r.history) ? r.history : [],
        }));
    }
    return l;
  }

  // The row as the app should treat it: user edits win over the import.
  function effective(r) {
    const o = r.override;
    let category_id = r.category_id;
    let group_id = r.group_id;
    let expense_type = r.expense_type;
    if (o && Object.prototype.hasOwnProperty.call(o, "category_id") && isSpend(r.transaction_type)) {
      category_id = o.category_id;
      const c = CATEGORY[category_id];
      group_id = c ? c.group_id : null;
      expense_type = c ? c.expense_type : o.expense_type || r.expense_type;
    }
    const review_required = o && o.reviewed ? false : isSpend(r.transaction_type) && category_id === null ? true : r.review_required;
    return { ...r, category_id, group_id, expense_type, review_required };
  }

  const merchantNorm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const dayNumber = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

  // Classifies every row of a validated export against the ledger. Pure — changes nothing.
  function planImport(ledger, data) {
    const byTxn = new Map();
    const byBank = new Map();
    for (const r of ledger.rows) {
      byTxn.set(r.txnId, r);
      for (const id of r.linkedIds || []) if (!byTxn.has(id)) byTxn.set(id, r);
      if (r.bank_transaction_id) byBank.set(`${r.account_id}|${r.bank_transaction_id}`, r);
    }
    const items = [];
    const claimed = new Set();
    data.transactions.forEach((t, index) => {
      const match = (t.bank_transaction_id && byBank.get(`${t.account_id}|${t.bank_transaction_id}`)) || byTxn.get(t.transaction_id) || null;
      if (!match) {
        items.push({ index, kind: "new", incoming: t });
        return;
      }
      claimed.add(match.uid);
      // An older identity of a row that has since been linked (e.g. its pending version) — nothing to do.
      if (match.txnId !== t.transaction_id && (match.linkedIds || []).includes(t.transaction_id)) {
        items.push({ index, kind: "unchanged", incoming: t, existingUid: match.uid });
        return;
      }
      if (match.status === "posted" && t.status === "pending") {
        items.push({ index, kind: "downgradeRefused", incoming: t, existingUid: match.uid });
        return;
      }
      const changes = IMPORT_FIELDS.filter((f) => match[f] !== t[f]).map((f) => ({ field: f, from: match[f], to: t[f] }));
      const catDiffers = CATEGORY_FIELDS.some((f) => match[f] !== t[f]) || match.review_required !== t.review_required;
      const overridden = !!(match.override && Object.prototype.hasOwnProperty.call(match.override, "category_id"));
      const conflict = catDiffers && overridden && t.category_id !== match.override.category_id;
      if (catDiffers && !overridden) for (const f of CATEGORY_FIELDS) if (match[f] !== t[f]) changes.push({ field: f, from: match[f], to: t[f] });
      if (!changes.length && !conflict && !(catDiffers && !overridden)) items.push({ index, kind: "unchanged", incoming: t, existingUid: match.uid });
      else items.push({ index, kind: "changed", incoming: t, existingUid: match.uid, changes, conflict });
    });

    // Second pass: new posted rows that probably settle an existing pending row.
    const pendings = ledger.rows.filter((r) => r.status === "pending" && !claimed.has(r.uid));
    const used = new Set();
    for (const it of items) {
      if (it.kind !== "new" || it.incoming.status !== "posted") continue;
      const t = it.incoming;
      let best = null;
      for (const p of pendings) {
        if (used.has(p.uid) || p.account_id !== t.account_id || p.transaction_type !== t.transaction_type) continue;
        const days = Math.abs(dayNumber(p.transaction_date) - dayNumber(t.transaction_date));
        if (days > 7) continue;
        const sameMerchant = merchantNorm(p.merchant) === merchantNorm(t.merchant) || normalizeDescription(p.raw_description).split(" ").slice(0, 2).join(" ") === normalizeDescription(t.raw_description).split(" ").slice(0, 2).join(" ");
        const close = Math.abs(p.amount_minor - t.amount_minor) <= Math.max(100, Math.abs(p.amount_minor) * 0.3); // tips settle later
        if (!sameMerchant || !close) continue;
        const score = days + Math.abs(p.amount_minor - t.amount_minor) / 1000;
        if (!best || score < best.score) best = { p, score };
      }
      if (best) {
        used.add(best.p.uid);
        it.kind = "pendingLink";
        it.existingUid = best.p.uid;
      }
    }

    const count = (k) => items.filter((i) => i.kind === k).length;
    const priorBatch = ledger.batches.find((b) => b.export_id === data.export_id) || null;
    return {
      items,
      counts: { new: count("new"), unchanged: count("unchanged"), changed: count("changed"), pendingLink: count("pendingLink"), downgradeRefused: count("downgradeRefused"), conflicts: items.filter((i) => i.conflict).length },
      summary: summarize(data.transactions),
      priorBatch,
    };
  }

  function rowFromIncoming(t, batchId) {
    return {
      uid: newUid(),
      txnId: t.transaction_id,
      fingerprint: t.fingerprint,
      occurrence: t.occurrence,
      account_id: t.account_id,
      transaction_date: t.transaction_date,
      date_basis: t.date_basis,
      posting_date: t.posting_date,
      raw_description: t.raw_description,
      merchant: t.merchant,
      amount_minor: t.amount_minor,
      currency: t.currency,
      transaction_type: t.transaction_type,
      status: t.status,
      category_id: t.category_id,
      group_id: t.group_id,
      expense_type: t.expense_type,
      classification_confidence: t.classification_confidence,
      review_required: t.review_required,
      notes: t.notes,
      bank_transaction_id: t.bank_transaction_id,
      sourceRefs: t.source_refs.map((s) => ({ batchId, ...s })),
      linkedIds: [],
      override: null,
      proposed: null,
      history: [],
    };
  }

  // Applies a plan atomically and returns a new ledger. `unlink` = set of item indexes
  // whose suggested pending→posted link the user rejected (those import as new rows).
  function applyImport(ledger, data, plan, { unlink = new Set(), fileName = "", now = new Date().toISOString() } = {}) {
    const batchId = newUid().replace(/^x_/, "b_");
    const rows = ledger.rows.map((r) => r);
    const at = new Map(rows.map((r, i) => [r.uid, i]));
    const counts = { new: 0, changed: 0, linked: 0, unchanged: 0, refused: 0 };
    const refsFor = (t) => t.source_refs.map((s) => ({ batchId, ...s }));

    for (const it of plan.items) {
      const t = it.incoming;
      if (it.kind === "new" || (it.kind === "pendingLink" && unlink.has(it.index))) {
        rows.push(rowFromIncoming(t, batchId));
        counts.new++;
      } else if (it.kind === "unchanged") {
        counts.unchanged++;
      } else if (it.kind === "downgradeRefused") {
        counts.refused++;
      } else {
        const i = at.get(it.existingUid);
        const old = rows[i];
        const r = { ...old, history: [...old.history], sourceRefs: [...old.sourceRefs, ...refsFor(t)] };
        const log = (field, from, to) => r.history.push({ at: now, batchId, field, from, to });
        for (const f of IMPORT_FIELDS) {
          if (old[f] !== t[f]) {
            log(f, old[f], t[f]);
            r[f] = t[f];
          }
        }
        const overridden = !!(old.override && Object.prototype.hasOwnProperty.call(old.override, "category_id"));
        if (overridden) {
          if (t.category_id !== old.override.category_id) r.proposed = { category_id: t.category_id, group_id: t.group_id, expense_type: t.expense_type, batchId };
        } else {
          for (const f of CATEGORY_FIELDS) {
            if (old[f] !== t[f]) {
              log(f, old[f], t[f]);
              r[f] = t[f];
            }
          }
          r.proposed = null;
        }
        r.review_required = t.review_required;
        if (it.kind === "pendingLink") {
          r.linkedIds = [...old.linkedIds, old.txnId];
          log("transaction_id", old.txnId, t.transaction_id);
          counts.linked++;
        } else counts.changed++;
        r.txnId = t.transaction_id;
        r.fingerprint = t.fingerprint;
        r.occurrence = t.occurrence;
        r.bank_transaction_id = t.bank_transaction_id ?? old.bank_transaction_id;
        rows[i] = r;
      }
    }

    const accounts = { ...ledger.accounts };
    for (const a of data.accounts) accounts[a.id] = { ...(accounts[a.id] || {}), ...a };
    const batch = {
      id: batchId,
      export_id: data.export_id,
      importedAt: now,
      fileName,
      mapping_version: data.mapping_version,
      period: data.period,
      sources: data.sources.map((s) => ({ ...s })),
      coverage_notes: data.reconciliation.coverage_notes,
      counts,
    };
    return { ledger: { accounts, batches: [...ledger.batches, batch], rows }, counts, batchId };
  }

  // ---- Aggregation (cents) ----
  const UNCAT = "__uncategorized";

  // Effective spending rows (purchases & refunds) with optional filters.
  function spendRows(ledger, { status = "posted", accounts = null, expenseType = "all", categories = null, search = "", from = null, to = null, reviewOnly = false } = {}) {
    const q = search.trim().toLowerCase();
    const out = [];
    for (const raw of ledger.rows) {
      if (!isSpend(raw.transaction_type)) continue;
      const r = effective(raw);
      if (status !== "all" && r.status !== status) continue;
      if (accounts && !accounts.has(r.account_id)) continue;
      if (expenseType !== "all" && r.expense_type !== expenseType) continue;
      if (categories && !categories.has(r.category_id || UNCAT)) continue;
      const m = monthOf(r.transaction_date);
      if (from && m < from) continue;
      if (to && m > to) continue;
      if (reviewOnly && !r.review_required) continue;
      if (q && !`${r.merchant} ${r.raw_description}`.toLowerCase().includes(q)) continue;
      out.push(r);
    }
    return out;
  }

  // { "2026-10": { total, personal, business, unallocated, byCategory: {id: cents}, byGroup: {id: cents}, count } }
  function monthBreakdown(rows) {
    const out = {};
    for (const r of rows) {
      const m = monthOf(r.transaction_date);
      const o = (out[m] = out[m] || { total: 0, personal: 0, business: 0, unallocated: 0, byCategory: {}, byGroup: {}, count: 0 });
      const a = r.amount_minor;
      o.total += a;
      o.count++;
      if (r.expense_type === "personal") o.personal += a;
      else if (r.expense_type === "business") o.business += a;
      else o.unallocated += a;
      const c = r.category_id || UNCAT;
      const g = r.group_id || UNCAT;
      o.byCategory[c] = (o.byCategory[c] || 0) + a;
      o.byGroup[g] = (o.byGroup[g] || 0) + a;
    }
    return out;
  }

  function merchantTotals(rows) {
    const map = new Map();
    for (const r of rows) {
      const k = r.merchant || r.raw_description;
      const o = map.get(k) || { merchant: k, total: 0, count: 0, category_id: r.category_id, months: new Set() };
      o.total += r.amount_minor;
      if (r.transaction_type === "purchase") o.count++;
      o.months.add(monthOf(r.transaction_date));
      map.set(k, o);
    }
    return [...map.values()].map((o) => ({ ...o, months: o.months.size })).sort((a, b) => b.total - a.total);
  }

  function nonSpendingRows(ledger) {
    return ledger.rows.filter((r) => !isSpend(r.transaction_type));
  }

  // Months touched by the ledger that are NOT fully covered by the union of all imported
  // sources' date ranges (plus the current month, which is never complete).
  function partialMonths(ledger, todayISO) {
    const ranges = [];
    for (const b of ledger.batches) for (const s of b.sources || []) if (s.first_date && s.last_date) ranges.push([s.first_date, s.last_date]);
    ranges.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const merged = [];
    for (const [a, b] of ranges) {
      const last = merged[merged.length - 1];
      if (last && dayNumber(a) <= dayNumber(last[1]) + 1) {
        if (b > last[1]) last[1] = b;
      } else merged.push([a, b]);
    }
    const months = new Set(ledger.rows.map((r) => monthOf(r.transaction_date)));
    const partial = new Set();
    for (const m of months) {
      const first = `${m}-01`;
      const [y, mo] = m.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const last = `${m}-${String(lastDay).padStart(2, "0")}`;
      if (!merged.some(([a, b]) => a <= first && b >= last)) partial.add(m);
    }
    if (todayISO) partial.add(monthOf(todayISO));
    return partial;
  }

  // ---- Spending over time (day by day) ----
  const isoFromDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  function addMonths(key, delta) {
    const [y, m] = key.split("-").map(Number);
    const t = y * 12 + (m - 1) + delta;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  }
  // First and last day of the `months`-long period ending with month `endMonth` ("YYYY-MM").
  function periodBounds(endMonth, months) {
    const startMonth = addMonths(endMonth, -(months - 1));
    const [y, m] = endMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { start: `${startMonth}-01`, end: `${endMonth}-${String(lastDay).padStart(2, "0")}` };
  }
  // Per-day and running totals (cents) of `rows` from start to end inclusive.
  function dailySeries(rows, start, end) {
    const s = dayNumber(start);
    const n = dayNumber(end) - s + 1;
    const daily = new Array(Math.max(0, n)).fill(0);
    for (const r of rows) {
      const d = dayNumber(r.transaction_date) - s;
      if (d >= 0 && d < n) daily[d] += r.amount_minor;
    }
    const cumulative = [];
    let run = 0;
    for (const v of daily) cumulative.push((run += v));
    return { dates: daily.map((_, i) => isoFromDay(s + i)), daily, cumulative };
  }
  // Earliest and latest dates any imported source covers ({start, end} or null).
  function coverage(ledger) {
    let start = null;
    let end = null;
    for (const b of ledger.batches) {
      for (const s of b.sources || []) {
        if (s.first_date && (!start || s.first_date < start)) start = s.first_date;
        if (s.last_date && (!end || s.last_date > end)) end = s.last_date;
      }
    }
    return start && end ? { start, end } : null;
  }

  // ---- Budget link ----
  // Ordered guesses: the first Budget category whose name matches wins.
  const MAP_HINTS = {
    groceries: [/grocer/i],
    restaurants_takeaway: [/dining|restaurant|takeout|takeaway/i],
    cafes_bakeries: [/caf[eé]|coffee/i, /dining/i],
    pubs_bars: [/drink|beer|\bbars?\b|pub/i],
    alcohol_retail: [/alcohol|lcbo|liquor/i, /drink|beer/i],
    clothing_accessories: [/cloth/i],
    household_shopping: [/household/i],
    misc_retail_convenience: [/misc|convenience/i, /household/i],
    public_transport_parking: [/parking|transit|transport/i],
    vehicle_expenses: [/vehicle|\bcar\b|fuel/i],
    entertainment_hobbies: [/hobb|entertain/i],
    lottery_gambling: [/lotter|gambl/i, /hobb|entertain/i],
    entertainment_subscriptions: [/subscri|stream/i, /hobb|entertain/i],
    software_subscriptions: [/software|subscri/i, /hobb|entertain/i],
    healthcare_pharmacy: [/health|pharm|medical/i, /personal care/i],
    fitness_supplements: [/gym|fitness/i],
    rent_housing: [/rent|housing|mortgage/i],
    utilities: [/utilit|hydro/i],
    phone_internet: [/phone|mobile/i, /internet/i],
    office_postage: [/office|postage/i, /household/i],
    travel_holidays: [/travel|holiday|vacation/i],
    personal_insurance: [/insurance/i],
  };
  function suggestCategoryMap(budgetCategories, existing = {}) {
    const map = {};
    const ids = new Set(budgetCategories.map((c) => c.id));
    for (const c of CATEGORIES) {
      if (Object.prototype.hasOwnProperty.call(existing, c.id) && (existing[c.id] === null || ids.has(existing[c.id]))) {
        map[c.id] = existing[c.id];
        continue;
      }
      let hit = null;
      for (const re of MAP_HINTS[c.id] || []) {
        hit = budgetCategories.find((b) => re.test(b.name));
        if (hit) break;
      }
      map[c.id] = hit ? hit.id : null;
    }
    return map;
  }

  // Posted personal spending in the old { id, date, amount ($), description, categoryId } shape,
  // so the budget, overview and forecast maths keep working. Business is kept separate.
  function toBudgetTransactions(ledger, categoryMap) {
    const out = [];
    for (const r of spendRows(ledger, { status: "posted" })) {
      if (r.expense_type === "business") continue;
      out.push({ id: r.uid, date: r.transaction_date, amount: r.amount_minor / 100, description: r.merchant, categoryId: (r.category_id && categoryMap[r.category_id]) || null, paidBy: null });
    }
    return out;
  }

  const Ledger = {
    SCHEMA_VERSION, TAXONOMY_VERSION, GROUPS, CATEGORIES, CATEGORY, GROUP, TX_TYPES, TX_TYPE_LABEL, SPEND_TYPES, UNCAT,
    isSpend, normalizeDescription, fingerprint, summarize, sameSummary, validateExport,
    emptyLedger, normalizeLedger, effective, planImport, applyImport,
    spendRows, monthBreakdown, merchantTotals, nonSpendingRows, partialMonths,
    addMonths, periodBounds, dailySeries, coverage,
    suggestCategoryMap, toBudgetTransactions,
  };
  root.Ledger = Ledger;
  if (typeof module !== "undefined" && module.exports) module.exports = Ledger;
})(typeof window !== "undefined" ? window : globalThis);
