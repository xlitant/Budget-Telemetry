const { useState, useEffect, useMemo, useRef } = React;


// ============================================================
// 2026 Ontario + federal tax engine
// ============================================================

const FED_BRACKETS = [
  { upto: 58523, rate: 0.14 },
  { upto: 117045, rate: 0.205 },
  { upto: 181440, rate: 0.26 },
  { upto: 258482, rate: 0.29 },
  { upto: Infinity, rate: 0.33 },
];
const FED_BPA = 16452;

const ON_BRACKETS = [
  { upto: 52886, rate: 0.0505 },
  { upto: 105775, rate: 0.0915 },
  { upto: 150000, rate: 0.1116 },
  { upto: 220000, rate: 0.1216 },
  { upto: Infinity, rate: 0.1316 },
];
const ON_BPA = 12989;
const ON_SURTAX_T1 = 5554;
const ON_SURTAX_T2 = 7108;

const CPP_EXEMPTION = 3500;
const CPP_YMPE = 74600;
const CPP2_CEILING = 85000;
const CPP_RATE = 0.0595;
const CPP2_RATE = 0.04;

const EI_MAX_INSURABLE = 68900;
const EI_RATE = 0.0163;

function progressiveTax(income, brackets) {
  let tax = 0;
  let prev = 0;
  for (const b of brackets) {
    if (income <= prev) break;
    tax += (Math.min(income, b.upto) - prev) * b.rate;
    prev = b.upto;
  }
  return tax;
}

function ontarioHealthPremium(income) {
  if (income <= 20000) return 0;
  if (income <= 25000) return Math.min(300, 0.06 * (income - 20000));
  if (income <= 36000) return 300;
  if (income <= 38500) return 300 + Math.min(150, 0.06 * (income - 36000));
  if (income <= 48000) return 450;
  if (income <= 48600) return 450 + Math.min(150, 0.25 * (income - 48000));
  if (income <= 72000) return 600;
  if (income <= 72600) return 600 + Math.min(150, 0.25 * (income - 72000));
  if (income <= 200000) return 750;
  if (income <= 200600) return 750 + Math.min(150, 0.25 * (income - 200000));
  return 900;
}

function calcNet(gross) {
  const fedTax = Math.max(0, progressiveTax(gross, FED_BRACKETS) - FED_BPA * 0.14);
  const onBaseTax = Math.max(0, progressiveTax(gross, ON_BRACKETS) - ON_BPA * 0.0505);
  let surtax = 0;
  if (onBaseTax > ON_SURTAX_T1) surtax += 0.2 * (onBaseTax - ON_SURTAX_T1);
  if (onBaseTax > ON_SURTAX_T2) surtax += 0.36 * (onBaseTax - ON_SURTAX_T2);
  const onTax = onBaseTax + surtax + ontarioHealthPremium(gross);
  const cpp1 = CPP_RATE * Math.max(0, Math.min(gross, CPP_YMPE) - CPP_EXEMPTION);
  const cpp2 = CPP2_RATE * Math.max(0, Math.min(gross, CPP2_CEILING) - CPP_YMPE);
  const ei = EI_RATE * Math.min(gross, EI_MAX_INSURABLE);
  const totalDeductions = fedTax + onTax + cpp1 + cpp2 + ei;
  const annualNet = gross - totalDeductions;
  return { annualNet, monthlyNet: annualNet / 12, annualTax: totalDeductions };
}

// ============================================================
// Personal budget model
// This is YOUR budget: your take-home pay against your share of costs.
// Each category says how its bill is split with your partner:
//   mine   — you pay it all (amount = your amount)
//   income — shared in proportion to take-home pay (amount = the full bill)
//   even   — shared 50/50 (amount = the full bill)
// Your partner's income is only used to work out the "income" percentage.
// ============================================================

const LEFTOVER_NAME = "Leftover / savings";
const LEFTOVER_ID = "__leftover";

const GROUPS = ["Housing", "Food", "Transport", "Bills", "Lifestyle", "Other"];
const GROUP_COLORS = {
  Housing: "#7C6FF2",
  Food: "#3DD6A0",
  Transport: "#FFC145",
  Bills: "#5BC8E8",
  Lifestyle: "#FF8A3D",
  Other: "#9AA6BA",
};
const FREQS = {
  monthly: { label: "Monthly", perMonth: 1 },
  annual: { label: "Yearly", perMonth: 1 / 12 },
};
const CATEGORY_TYPES = { fixed: "Fixed bill", variable: "Varies month to month" };
const SPLITS = { mine: "Just me", income: "Shared by take-home pay", even: "Shared 50 / 50" };
const PERSON_IDS = ["a", "b"]; // a = you, b = your partner

let idCounter = 0;
const newId = (prefix = "c") =>
  `${prefix}_${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Starter categories. Everything starts at the typical downtown Toronto amount for one
// person, except rent and vehicle, which are sized from your combined take-home pay
// (30% and 10%) and split by income. `legacy` is the name used by the first version.
const TORONTO_TEMPLATE = [
  { name: "Rent", legacy: "Rent (30% cap)", group: "Housing", type: "fixed", split: "income", pctOfNet: 0.3, avgPer: 1470 },
  { name: "Groceries", group: "Food", type: "variable", split: "even", avgPer: 470 },
  { name: "Hobbies & entertainment", group: "Lifestyle", type: "variable", split: "mine", avgPer: 200 },
  { name: "Clothing & personal care", group: "Lifestyle", type: "variable", split: "mine", avgPer: 195 },
  { name: "Parking", group: "Transport", type: "fixed", split: "mine", avgPer: 150 },
  { name: "Utilities (hydro/internet)", group: "Bills", type: "fixed", split: "mine", avgPer: 160 },
  { name: "Phone", group: "Bills", type: "fixed", split: "mine", avgPer: 75 },
  { name: "Household bills", group: "Bills", type: "fixed", split: "mine", avgPer: 105 },
  { name: "Dining out", group: "Food", type: "variable", split: "mine", avgPer: 250 },
  { name: "Beers/drinks out", group: "Lifestyle", type: "variable", split: "mine", avgPer: 150 },
  { name: "Gym", group: "Lifestyle", type: "fixed", split: "mine", avgPer: 80 },
  { name: "Vehicle", legacy: "Vehicle (your half)", group: "Transport", type: "fixed", split: "income", pctOfNet: 0.1, avgPer: 686 },
];

// Take-home pay for one person: their own figure if entered, otherwise the tax estimate.
function personNet(p) {
  const est = calcNet(Math.max(0, Number(p.gross) || 0));
  const overridden = Number(p.netOverride) > 0;
  return {
    monthlyNet: overridden ? Number(p.netOverride) : est.monthlyNet,
    estimatedMonthlyNet: est.monthlyNet,
    annualTax: est.annualTax,
    overridden,
  };
}

const householdNet = (people) => people.reduce((s, p) => s + personNet(p).monthlyNet, 0);

// Your fraction of income-split bills, from two monthly take-home figures.
function shareFromNets(mine, partner) {
  const total = mine + partner;
  return total > 0 ? mine / total : 0.5;
}
const incomeShare = (people) => shareFromNets(personNet(people[0]).monthlyNet, personNet(people[1]).monthlyNet);

// The full bill per month (yearly costs spread over 12 months).
function monthlyCost(c) {
  return Math.max(0, Number(c.amount) || 0) * (FREQS[c.freq]?.perMonth ?? 1);
}
const splitFraction = (split, share) => (split === "even" ? 0.5 : split === "income" ? share : 1);
// What a category costs YOU per month.
const myShare = (c, share) => monthlyCost(c) * splitFraction(c.split, share);

// Builds the starter categories. `legacyOverrides` are the per-person slider values saved
// by the first version (keyed by its category names) — those were already "your share",
// so they're converted back to full bills where a category is shared.
function buildTemplateCategories(people, legacyOverrides = {}) {
  const share = incomeShare(people);
  const combined = householdNet(people);
  return TORONTO_TEMPLATE.map((t) => {
    let full = t.pctOfNet ? combined * t.pctOfNet : t.avgPer / splitFraction(t.split, share);
    const ov = legacyOverrides[t.legacy || t.name];
    if (typeof ov === "number" && ov >= 0) {
      const frac = splitFraction(t.split, share);
      full = frac > 0 ? ov / frac : ov;
    }
    return {
      id: newId(),
      name: t.name,
      amount: Math.round(full),
      freq: "monthly",
      type: t.type,
      split: t.split,
      group: t.group,
      avg: t.avgPer, // what a typical person pays — compared with YOUR share
    };
  });
}

// The leftover benchmark is a savings RATE (from the original $80k baseline),
// so it stays meaningful at any income.
const AVG_SAVINGS_RATE = (() => {
  const net = calcNet(80000).monthlyNet;
  const avgTotal = TORONTO_TEMPLATE.reduce((s, t) => s + t.avgPer, 0);
  return (net - avgTotal) / net;
})();

function buildBudget(household, cats, showBenchmark = true) {
  const [me, partner] = household.people;
  const nets = household.people.map(personNet);
  const monthlyNet = nets[0].monthlyNet;
  const share = shareFromNets(nets[0].monthlyNet, nets[1].monthlyNet);

  const categories = cats.map((c) => ({
    ...c,
    full: monthlyCost(c),
    fraction: splitFraction(c.split, share),
    value: myShare(c, share),
    avg: showBenchmark && typeof c.avg === "number" ? c.avg : null,
    benchmark: showBenchmark,
  }));
  const expenseTotal = categories.reduce((s, d) => s + d.value, 0);
  const avgExpenseTotal = categories.reduce((s, d) => s + (d.avg ?? 0), 0);
  const leftover = monthlyNet - expenseTotal;
  categories.push({
    id: LEFTOVER_ID,
    name: LEFTOVER_NAME,
    value: leftover,
    avg: showBenchmark ? monthlyNet * AVG_SAVINGS_RATE : null,
    benchmark: showBenchmark,
    isLeftover: true,
    group: "Savings",
  });

  // Shared bills summary: what you and your partner each put toward them.
  const shared = categories.filter((c) => !c.isLeftover && c.split !== "mine");
  const sharedTotal = shared.reduce((s, c) => s + c.full, 0);
  const myPart = shared.reduce((s, c) => s + c.value, 0);

  return {
    categories,
    monthlyNet,
    expenseTotal,
    avgExpenseTotal,
    leftover,
    annualTax: nets[0].annualTax,
    grossTotal: Number(me.gross) || 0,
    effectiveRate: me.gross > 0 ? nets[0].annualTax / me.gross : 0,
    nets,
    share,
    partnerName: partner.name,
    shared: { total: sharedTotal, mine: myPart, partner: sharedTotal - myPart, count: shared.length },
  };
}

// ============================================================
// Transactions — parsing bank CSVs, categorising, month maths.
// A transaction is { id, date: "YYYY-MM-DD", amount, description, categoryId, paidBy }.
// amount > 0 is money spent; < 0 is a refund. categoryId null = uncategorised.
// ============================================================

const UNCATEGORIZED = "__none";
const pad2 = (n) => String(n).padStart(2, "0");

const currentMonthKey = () => todayISO().slice(0, 7);
function shiftMonth(key, delta) {
  let [y, m] = key.split("-").map(Number);
  m += delta;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${pad2(m)}`;
}
function monthLabel(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
const daysInMonth = (key) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m, 0).getDate();
};
// Fraction of the month that has passed: 1 for past months, 0 for future ones.
function monthElapsed(key) {
  const cur = currentMonthKey();
  if (key < cur) return 1;
  if (key > cur) return 0;
  return new Date().getDate() / daysInMonth(key);
}
function shortDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// ---- CSV ----

function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).slice(0, 10).join("\n");
  const counts = [",", ";", "\t"].map((d) => [d, sample.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

// RFC 4180-style: quoted fields, "" escapes, commas/newlines inside quotes, CRLF.
function parseCSV(text, delim = detectDelimiter(text)) {
  text = text.replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

// "$1,234.56", "-12.50", "(12.50)", "12.50-", "CAD 4.00" -> number; anything else -> null
function parseAmount(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/CAD|USD|\$|\s/gi, "");
  if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  else if (s.startsWith("+")) s = s.slice(1);
  s = s.replace(/,/g, "");
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = parseFloat(s);
  return neg ? -n : n;
}

const DATE_FORMATS = { mdy: "Month first (11/03/2026)", dmy: "Day first (03/11/2026)" };

// Returns "YYYY-MM-DD" or null. `fmt` only matters for ambiguous a/b/yyyy dates.
function parseDateWith(raw, fmt = "mdy") {
  const s = String(raw || "").trim();
  if (!s) return null;
  let y, m, d, mt;
  if ((mt = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [y, m, d] = [+mt[1], +mt[2], +mt[3]];
  else if ((mt = s.match(/^(\d{4})(\d{2})(\d{2})$/))) [y, m, d] = [+mt[1], +mt[2], +mt[3]];
  else if ((mt = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    const a = +mt[1], b = +mt[2];
    y = +mt[3];
    if (y < 100) y += 2000;
    if (fmt === "dmy") [d, m] = [a, b];
    else [m, d] = [a, b];
  } else if (/[a-z]/i.test(s)) {
    const t = Date.parse(s);
    if (isNaN(t)) return null;
    const dt = new Date(t);
    [y, m, d] = [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()];
  } else return null;
  if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(`${y}-${pad2(m)}`))) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function guessDateFormat(values) {
  let firstOver12 = false, secondOver12 = false;
  for (const v of values) {
    const mt = String(v || "").trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/);
    if (!mt) continue;
    if (+mt[1] > 12) firstOver12 = true;
    if (+mt[2] > 12) secondOver12 = true;
  }
  return firstOver12 && !secondOver12 ? "dmy" : "mdy";
}

// A first row is a header if nothing in it parses as a date or an amount.
const looksLikeHeader = (row) =>
  row.some((c) => /[a-z]/i.test(c)) && !row.some((c) => parseDateWith(c) || parseAmount(c) !== null);

// Best guess at which columns hold what. Returns column indexes (or null).
function guessColumns(rows, hasHeader) {
  const header = hasHeader ? rows[0] : [];
  const body = (hasHeader ? rows.slice(1) : rows).slice(0, 30);
  const n = Math.max(0, ...rows.map((r) => r.length));
  const cols = [...Array(n).keys()];
  const byName = (re) => {
    const i = header.findIndex((h) => re.test(h || ""));
    return i >= 0 ? i : null;
  };
  const share = (i, test) => (body.length ? body.filter((r) => test(r[i])).length / body.length : 0);
  const isDate = (i) => share(i, (v) => parseDateWith(v)) >= 0.8;
  // Numeric = every non-empty cell is an amount. Money-in columns are mostly blank, so
  // judge by the filled cells only (but need at least one).
  const isNum = (i) => {
    const filled = body.map((r) => r[i]).filter((v) => v);
    return filled.length > 0 && filled.filter((v) => parseAmount(v) !== null).length / filled.length >= 0.9;
  };

  let date = byName(/date|posted/i);
  let desc = byName(/desc|payee|merchant|name|details|memo|narrative|transaction$/i);
  let amount = byName(/^amount|^amt|^value|^cad\b/i);
  let debit = byName(/debit|withdraw|money out|paid out|charges?$/i);
  let credit = byName(/credit|deposit|money in|paid in|payments?$/i);

  if (date == null) date = cols.find(isDate) ?? null;
  const numeric = cols.filter((i) => i !== date && isNum(i));
  if (amount == null && debit == null) {
    // Headerless bank files often go: date, description, debit, credit, balance.
    if (!hasHeader && numeric.length >= 3) [debit, credit] = numeric;
    else amount = numeric[0] ?? null;
  }
  if (desc == null) {
    const avgLen = (i) => body.reduce((s, r) => s + (r[i] || "").length, 0) / (body.length || 1);
    desc = cols.filter((i) => ![date, amount, debit, credit].includes(i) && !isNum(i) && !isDate(i)).sort((a, b) => avgLen(b) - avgLen(a))[0] ?? null;
  }
  const mode = amount == null && (debit != null || credit != null) ? "split" : "single";
  return { date, desc, amount, debit, credit, mode };
}

// For a single amount column: are purchases shown as negative or positive numbers?
function guessSign(rows, col) {
  const vals = rows.map((r) => parseAmount(r[col])).filter((v) => v !== null && v !== 0);
  const neg = vals.filter((v) => v < 0).length;
  return neg > vals.length / 2 ? "negative" : "positive";
}

// Turns parsed CSV rows into candidate transactions (spend > 0, money in < 0).
function readImportRows(rows, map) {
  const out = [];
  rows.forEach((r, i) => {
    const date = parseDateWith(r[map.date], map.dateFormat);
    let spend = null;
    if (map.mode === "split") {
      const d = parseAmount(r[map.debit]);
      const c = parseAmount(r[map.credit]);
      if (d !== null || c !== null) spend = Math.abs(d || 0) - Math.abs(c || 0);
    } else {
      const v = parseAmount(r[map.amount]);
      if (v !== null) spend = map.sign === "negative" ? -v : v;
    }
    if (!date || spend === null || spend === 0) return;
    out.push({ row: i, date, amount: Math.round(spend * 100) / 100, description: (r[map.desc] || "").replace(/\s+/g, " ").trim() });
  });
  return out;
}

// ---- Categorising ----

const DESC_NOISE = new Set(["pos", "purchase", "debit", "visa", "interac", "card", "payment", "pre", "authorized", "www", "com", "ca", "inc", "ltd", "the", "pmt", "ach", "e", "tfr", "on", "qc", "bc", "ab"]);
const normalizeDesc = (s) =>
  String(s || "").toLowerCase().replace(/[^a-z&]+/g, " ").split(" ").filter((w) => w.length >= 2 && !DESC_NOISE.has(w)).join(" ");
// "COSTCO WHOLESALE #1234 TORONTO ON" -> "costco wholesale": the bit that identifies the merchant.
const merchantKey = (s) => normalizeDesc(s).split(" ").slice(0, 2).join(" ");

// Fallback hints when no learned rule matches: [pattern, word that appears in your category name].
const KEYWORD_HINTS = [
  [/uber ?eats|skip ?the ?dishes|doordash|restaurant|pizza|burger|sushi|cafe|coffee|starbucks|tim hortons|mcdonald/, "dining"],
  [/\blcbo\b|beer store|\bbar\b|\bpub\b|brew|liquor|wine rack/, "drinks"],
  [/grocer|loblaw|no frills|metro|sobeys|costco|farm boy|freshco|food basics|longo|t ?& ?t|walmart/, "groceries"],
  [/\brent\b|property management|landlord/, "rent"],
  [/green p|impark|parking|\bhonk\b|precise park/, "parking"],
  [/fido|koodo|freedom mobile|public mobile|chatr|virgin plus|\btelus\b|wireless/, "phone"],
  [/hydro|enbridge|toronto water|internet|\bbell\b|rogers|teksavvy|utilit/, "utilities"],
  [/petro|esso|\bshell\b|ultramar|pioneer|\bgas\b|fuel|car wash|insurance|presto|\bttc\b|\blyft\b|\buber\b/, "vehicle"],
  [/goodlife|fitness|\bgym\b|yoga|climb|f45|equinox|anytime fit/, "gym"],
  [/steam|playstation|nintendo|xbox|netflix|spotify|disney|cineplex|ticketmaster|crave/, "hobbies"],
  [/winners|h ?& ?m|uniqlo|zara|sephora|shoppers|salon|barber|aritzia|simons|clothing/, "clothing"],
];

// Picks a category for a description: your learned rules first (longest match wins),
// then keyword hints that match one of your category names. Returns { categoryId, via }.
function suggestCategory(description, rules, categories) {
  const text = normalizeDesc(description);
  const ids = new Set(categories.map((c) => c.id));
  let best = null;
  for (const r of rules) {
    if (r.match && ids.has(r.categoryId) && text.includes(r.match) && (!best || r.match.length > best.match.length)) best = r;
  }
  if (best) return { categoryId: best.categoryId, via: "rule" };
  const raw = String(description || "").toLowerCase();
  for (const [re, word] of KEYWORD_HINTS) {
    if (!re.test(raw)) continue;
    const c = categories.find((x) => x.name.toLowerCase().includes(word));
    if (c) return { categoryId: c.id, via: "guess" };
  }
  return { categoryId: null, via: null };
}

// Adds or updates "descriptions containing <match> -> category" rules.
function learnRules(rules, learned) {
  const next = [...rules];
  for (const { match, categoryId } of learned) {
    if (!match) continue;
    const i = next.findIndex((r) => r.match === match);
    if (i >= 0) next[i] = { ...next[i], categoryId };
    else next.push({ id: newId("r"), match, categoryId });
  }
  return next;
}

const dupKey = (t) => `${t.date}|${Math.round(Number(t.amount) * 100)}|${normalizeDesc(t.description)}`;

// Old (v3) expenses stored a fixed category label; map it onto the matching budget category.
const LEGACY_EXPENSE_WORDS = {
  Rent: "rent", Groceries: "groceries", Hobbies: "hobbies", Clothing: "clothing", Parking: "parking",
  Utilities: "utilities", Phone: "phone", "Dining Out": "dining", Drinks: "drinks", Gym: "gym",
  "Household bills": "household", Vehicle: "vehicle",
};
function migrateExpenses(expenses, categories) {
  return expenses
    .filter((e) => isObj(e) && typeof e.date === "string" && Number.isFinite(Number(e.amount)))
    .map((e) => {
      const word = LEGACY_EXPENSE_WORDS[e.category];
      const cat = word ? categories.find((c) => c.name.toLowerCase().includes(word)) : null;
      return { id: newId("t"), date: e.date.slice(0, 10), amount: Number(e.amount), description: "", categoryId: cat ? cat.id : null, paidBy: null };
    });
}

function normalizeTransaction(t) {
  return {
    id: typeof t.id === "string" && t.id ? t.id : newId("t"),
    date: typeof t.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayISO(),
    amount: Number.isFinite(Number(t.amount)) ? Number(t.amount) : 0,
    description: typeof t.description === "string" ? t.description : "",
    categoryId: typeof t.categoryId === "string" ? t.categoryId : null,
    paidBy: PERSON_IDS.includes(t.paidBy) ? t.paidBy : null,
  };
}

// ---- Month maths ----

// Your share of one logged purchase: purchases are logged as the full bill, and the
// category's split decides your part. Uncategorised purchases count in full.
function txShare(t, catById, share) {
  const c = catById.get(t.categoryId);
  return t.amount * (c ? splitFraction(c.split, share) : 1);
}

// Planned vs spent for one month — all in YOUR share. Monthly categories compare this
// month's spending with their monthly amount; yearly categories compare year-to-date
// spending with the yearly amount. `share` is your fraction of income-split bills.
function monthStats(transactions, categories, key, share = 0.5) {
  const catById = new Map(categories.map((c) => [c.id, c]));
  const year = key.slice(0, 4);
  const month = new Map();
  const ytd = new Map();
  let total = 0, count = 0;
  for (const t of transactions) {
    const id = catById.has(t.categoryId) ? t.categoryId : UNCATEGORIZED;
    const mine = txShare(t, catById, share);
    if (t.date.startsWith(key)) {
      month.set(id, (month.get(id) || 0) + mine);
      total += mine;
      count++;
    }
    if (t.date.slice(0, 4) === year && t.date.slice(0, 7) <= key) ytd.set(id, (ytd.get(id) || 0) + mine);
  }
  const rows = categories.map((c) => {
    const yearly = c.freq === "annual";
    const planned = myShare(c, share);
    return {
      category: c,
      yearly,
      planned: yearly ? planned * 12 : planned,
      spent: yearly ? ytd.get(c.id) || 0 : month.get(c.id) || 0,
      monthSpent: month.get(c.id) || 0,
    };
  });
  const monthlyRows = rows.filter((r) => !r.yearly);
  const plannedMonthly = monthlyRows.reduce((s, r) => s + r.planned, 0);
  const uncategorized = month.get(UNCATEGORIZED) || 0;
  // Uncategorised spending counts against the monthly plan; yearly categories don't.
  const spentMonthly = monthlyRows.reduce((s, r) => s + r.spent, 0) + uncategorized;
  return { rows, total, count, uncategorized, plannedMonthly, spentMonthly, leftMonthly: plannedMonthly - spentMonthly, elapsed: monthElapsed(key) };
}

// "over" = past its amount; "ahead" = spending faster than the month is passing.
// `elapsed` is how far through `key`'s month we are; yearly categories compare against
// how far through the year that month is.
function paceStatus(r, elapsed, key) {
  if (r.planned <= 0) return r.spent > 0 ? "over" : "ok";
  if (r.spent > r.planned + 0.5) return "over";
  const frac = r.yearly ? (Number(key.slice(5)) - 1 + elapsed) / 12 : elapsed;
  if (r.spent / r.planned > frac + 0.15 && frac < 1) return "ahead";
  return "ok";
}

// ============================================================
// Forecast — month-by-month cash flow with future events and scenarios.
// Event amounts are signed: + money in, − money out.
//   oneoff:    amount in one month (a bonus, a vacation)
//   recurring: amount every month from `month` to `endMonth` (a car payment, daycare)
//   income:    partner `person` earns `salary` per year from `month` to `endMonth`
//              (a raise; parental leave with an end month, after which pay returns)
// ============================================================

const EVENT_KINDS = {
  oneoff: "One-off",
  recurring: "Monthly change",
  income: "Income change",
};

function defaultForecast() {
  return {
    startBalance: null, // cash in chequing/savings today; null = not entered yet
    floor: null, // safety line; null = suggest 3 months of fixed bills
    horizon: 24,
    useActuals: true,
    scenarios: [{ id: "base", name: "Current plan", events: [] }],
    activeId: "base",
    compareId: null,
  };
}

function normalizeEvent(e) {
  const kind = EVENT_KINDS[e.kind] ? e.kind : "oneoff";
  const month = typeof e.month === "string" && /^\d{4}-\d{2}$/.test(e.month) ? e.month : shiftMonth(currentMonthKey(), 1);
  const endMonth = typeof e.endMonth === "string" && /^\d{4}-\d{2}$/.test(e.endMonth) && e.endMonth >= month ? e.endMonth : null;
  return {
    id: typeof e.id === "string" && e.id ? e.id : newId("e"),
    kind,
    name: typeof e.name === "string" ? e.name : "",
    month,
    endMonth: kind === "oneoff" ? null : endMonth,
    amount: Number.isFinite(Number(e.amount)) ? Number(e.amount) : 0,
    person: PERSON_IDS.includes(e.person) ? e.person : "a",
    salary: nonNeg(e.salary),
  };
}

function normalizeForecast(d) {
  const f = defaultForecast();
  if (!isObj(d)) return f;
  if (Number.isFinite(Number(d.startBalance)) && d.startBalance !== null) f.startBalance = Number(d.startBalance);
  if (Number.isFinite(Number(d.floor)) && d.floor !== null) f.floor = nonNeg(d.floor);
  if ([12, 24, 36].includes(Number(d.horizon))) f.horizon = Number(d.horizon);
  if (typeof d.useActuals === "boolean") f.useActuals = d.useActuals;
  if (Array.isArray(d.scenarios) && d.scenarios.length) {
    f.scenarios = d.scenarios.filter(isObj).map((s, i) => ({
      id: typeof s.id === "string" && s.id ? s.id : newId("s"),
      name: typeof s.name === "string" && s.name.trim() ? s.name : `Scenario ${i + 1}`,
      events: Array.isArray(s.events) ? s.events.filter(isObj).map(normalizeEvent) : [],
    }));
  }
  if (!f.scenarios.length) f.scenarios = defaultForecast().scenarios;
  const ids = f.scenarios.map((s) => s.id);
  f.activeId = ids.includes(d.activeId) ? d.activeId : ids[0];
  f.compareId = ids.includes(d.compareId) && d.compareId !== f.activeId ? d.compareId : null;
  return f;
}

const isActive = (e, key) => e.month <= key && (!e.endMonth || key <= e.endMonth);

// Average monthly spending per category over the last `n` complete months before `key`,
// but only if every one of those months has some logged spending (otherwise we'd be
// averaging in months where nothing was tracked).
function trailingAverages(transactions, key, n = 3) {
  const months = [...Array(n).keys()].map((i) => shiftMonth(key, -(i + 1)));
  const tracked = new Set(transactions.map((t) => t.date.slice(0, 7)));
  if (!months.every((m) => tracked.has(m))) return null;
  const set = new Set(months);
  const sums = new Map();
  for (const t of transactions) {
    if (!set.has(t.date.slice(0, 7)) || !t.categoryId) continue;
    sums.set(t.categoryId, (sums.get(t.categoryId) || 0) + t.amount);
  }
  const avg = new Map();
  for (const [id, s] of sums) avg.set(id, s / n);
  return avg;
}

// Runs one scenario forward from the month after `todayKey`, from YOUR point of view:
// income is your take-home; spending is your share of each bill, recalculated every
// month because a change in either income moves your share of income-split bills.
function runForecast({ household, categories, transactions, holdings, forecast: f, events, todayKey = currentMonthKey() }) {
  const avgs = f.useActuals ? trailingAverages(transactions, todayKey) : null;
  const usedAverage = [];
  // full monthly bill per category — logged averages (full bills) for categories that vary
  const bills = categories.map((c) => {
    if (avgs && c.type === "variable" && c.freq === "monthly" && avgs.has(c.id)) {
      usedAverage.push({ category: c, average: avgs.get(c.id) });
      return { c, full: avgs.get(c.id) };
    }
    return { c, full: monthlyCost(c) };
  });
  const spendingAt = (share) => bills.reduce((s, b) => s + b.full * splitFraction(b.c.split, share), 0);
  const baseShare = incomeShare(household.people);
  // Savings transfers are % of the budget's planned leftover, from whichever savings
  // stage is running that month.
  const plannedLeftover = personNet(household.people[0]).monthlyNet - categories.reduce((s, c) => s + myShare(c, baseShare), 0);
  const contribAt = (key) => LEFTOVER_OPTIONS.reduce((s, o) => s + allocAmount(holdings, o.name, plannedLeftover, key), 0);

  let balance = f.startBalance ?? 0;
  const rows = [];
  for (let i = 1; i <= f.horizon; i++) {
    const key = shiftMonth(todayKey, i);
    const notes = [];
    const nets = household.people.map((p, pi) => {
      // the latest-starting income change that covers this month wins
      const change = events
        .filter((e) => e.kind === "income" && e.person === p.id && isActive(e, key))
        .sort((a, b) => (a.month < b.month ? 1 : -1))[0];
      if (change) {
        notes.push(`${personLabel(p, pi)}: ${change.name || "income change"}`);
        return calcNet(change.salary).monthlyNet;
      }
      return personNet(p).monthlyNet;
    });
    const income = nets[0];
    const contrib = contribAt(key);
    const share = shareFromNets(nets[0], nets[1]);
    const spending = spendingAt(share);
    if (Math.abs(share - baseShare) > 0.005) notes.push(`your share of income-split bills ${Math.round(share * 100)}%`);
    let eventFlow = 0;
    for (const e of events) {
      if ((e.kind === "oneoff" && e.month === key) || (e.kind === "recurring" && isActive(e, key))) {
        eventFlow += e.amount;
        notes.push(`${e.name || EVENT_KINDS[e.kind]} ${e.amount >= 0 ? "+" : "−"}${fmt(Math.abs(e.amount))}`);
      }
    }
    const flow = income - spending - contrib + eventFlow;
    balance += flow;
    rows.push({ key, income, spending, share, contrib, eventFlow, flow, balance, notes });
  }
  const spending = spendingAt(baseShare);
  const contrib = contribAt(shiftMonth(todayKey, 1));
  const low = rows.reduce((m, r) => (r.balance < m.balance ? r : m), rows[0] || { balance: balance, key: todayKey });
  // Typical month once one-offs are excluded — used to extend the long-range projection.
  const last = rows[rows.length - 1];
  const oneoffsInLast = last ? events.filter((e) => e.kind === "oneoff" && e.month === last.key).reduce((s, e) => s + e.amount, 0) : 0;
  const steadyFlow = last ? last.flow - oneoffsInLast : 0;
  return { rows, spending, contrib, plannedLeftover, usedAverage, low, end: balance, steadyFlow };
}

// Suggested safety line: three months of your share of fixed bills.
const suggestedFloor = (categories, share = 0.5) =>
  Math.round(categories.filter((c) => c.type === "fixed").reduce((s, c) => s + myShare(c, share), 0) * 3);

// Net worth after `years`: cash (from the forecast, then its steady monthly flow) plus
// every savings account growing at its rate (scaled by bear/base/bull).
function netWorthAt(years, { cashResult, startCash, holdings, rateMult = 1 }) {
  const months = years * 12;
  const rows = cashResult.rows;
  let cash;
  if (months <= 0) cash = startCash;
  else if (months <= rows.length) cash = rows[months - 1].balance;
  else cash = cashResult.end + cashResult.steadyFlow * (months - rows.length);
  const invest = projectAccounts(holdings, cashResult.plannedLeftover, (o) => o.rate * rateMult, months).reduce((s, a) => s + a.points[months].value, 0);
  return { cash, invest, total: cash + invest };
}

// ============================================================
// Squarified treemap — every tile is a true rectangle, sized exactly
// to its share of net income, and biased toward square proportions.
// Category order is fixed, so tiles stay in roughly the same
// neighbourhood as values change.
// ============================================================

const WIDTH = 640;
const HEIGHT = 640;
const GAP = 3;

function buildTreemap(values) {
  const root = d3
    .hierarchy({ children: values.map((v, i) => ({ id: i, value: Math.max(v, 1) })) })
    .sum((d) => d.value);

  d3.treemap().tile(d3.treemapSquarify).size([WIDTH, HEIGHT]).paddingInner(GAP).round(false)(root);

  const leaves = new Array(values.length);
  root.leaves().forEach((leaf) => {
    leaves[leaf.data.id] = { x0: leaf.x0, y0: leaf.y0, x1: leaf.x1, y1: leaf.y1 };
  });
  return leaves;
}

// ============================================================
// Colors & comparison
// ============================================================

const GREEN = "#3DFFB0";
const RED = "#FF5470";
const NEUTRAL = "#8E9AAD";
const ACCENT = "#33D6FF";

// true = better than the Toronto benchmark, false = worse, null = no benchmark or within ~3%.
function isGood(d) {
  if (d.avg == null) return null;
  const delta = d.value - d.avg;
  if (Math.abs(delta) < Math.abs(d.avg) * 0.03) return null;
  if (d.isLeftover) return delta > 0;
  return delta < 0;
}
// With comparisons on: green/red/grey vs the benchmark. With them off: colour by group.
function colorFor(d) {
  if (!d.benchmark) return d.isLeftover ? (d.value >= 0 ? ACCENT : RED) : GROUP_COLORS[d.group] || NEUTRAL;
  const good = isGood(d);
  if (good === null) return NEUTRAL;
  return good ? GREEN : RED;
}

const fmt = (n) => (n < 0 ? `-$${Math.abs(Math.round(n)).toLocaleString()}` : `$${Math.round(n).toLocaleString()}`);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Animates an array of numbers toward new targets whenever they change.
function useAnimatedValues(targets, duration = 550) {
  const [display, setDisplay] = useState(targets);
  const fromRef = useRef(targets);
  const startRef = useRef(null);
  const rafRef = useRef(null);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setDisplay(targets);
      return;
    }
    fromRef.current = display;
    startRef.current = null;

    function tick(ts) {
      if (startRef.current === null) startRef.current = ts;
      const t = Math.min(1, (ts - startRef.current) / duration);
      const e = easeOutCubic(t);
      const next = targets.map((tv, i) => {
        const fv = fromRef.current[i] ?? tv;
        return fv + (tv - fv) * e;
      });
      setDisplay(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(targets.map((v) => Math.round(v)))]);

  return display;
}

// Animates a single number toward a new target — used for the counting header figure.
function useAnimatedNumber(target, duration = 650) {
  const arr = useAnimatedValues([target], duration);
  return arr[0];
}

// ============================================================
// Persistent store — the whole app's saved data lives in one versioned
// localStorage entry and is written automatically on every change.
// ============================================================

const STORE_KEY = "budget-telemetry:v2";
const LEGACY_HOLDINGS_KEY = "holdings:v1"; // read once for migration, never written or deleted
// v2: single salary + per-category slider overrides. v3: two partners + editable categories.
// v4: expenses -> transactions linked to category ids, plus learned categorising rules.
// v5: forecast settings, scenarios and events.
// v6: personal budget — categories say how they're split (mine / by income / 50-50).
const STORE_VERSION = 6;

const DEFAULT_HOLDINGS = {
  balances: {},
  contribs: {}, // legacy fixed $/month — converted to allocPct on load
  allocPct: {}, // % of your monthly leftover that goes into each account
  targets: {},
  roomUsed: {},
  goal: 100000,
  household: false,
  snapshots: [],
  goals: [{ name: "Retirement", target: 500000, accounts: ["RRSP", "TFSA"], deadline: null }],
  incomeSources: null, // null = "one salary source matching the budget salary"
};

const freshHoldings = () => JSON.parse(JSON.stringify(DEFAULT_HOLDINGS));

// people[0] is you; people[1] is your partner (their income only sets your share of
// income-split bills).
function defaultHousehold(gross = 80000) {
  return {
    people: [
      { id: "a", name: "You", gross, netOverride: null },
      { id: "b", name: "Partner", gross, netOverride: null },
    ],
  };
}

function defaultState() {
  const household = defaultHousehold();
  return {
    version: STORE_VERSION,
    household,
    categories: buildTemplateCategories(household.people),
    settings: { showBenchmark: true },
    transactions: [],
    rules: [],
    forecast: defaultForecast(),
    holdings: normalizeHoldings({}),
  };
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonNeg = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);

function normalizeHousehold(d) {
  const h = defaultHousehold();
  if (!isObj(d)) return h;
  if (Array.isArray(d.people)) {
    h.people = h.people.map((def, i) => {
      const p = isObj(d.people[i]) ? d.people[i] : {};
      // the previous version's placeholder names become You / Partner
      const named = typeof p.name === "string" && p.name.trim() && !/^Partner [12]$/.test(p.name.trim());
      return {
        id: def.id,
        name: named ? p.name : def.name,
        gross: typeof p.gross === "number" ? nonNeg(p.gross) : def.gross,
        netOverride: Number(p.netOverride) > 0 ? Number(p.netOverride) : null,
      };
    });
  }
  return h;
}

function normalizeCategory(c) {
  let split = SPLITS[c.split] ? c.split : null;
  let avg = typeof c.avg === "number" && c.avg >= 0 ? c.avg : null;
  if (!split && typeof c.owner === "string") {
    // v3–v5 household categories: "each"/one-partner amounts were per person -> yours;
    // "shared" amounts were the full bill -> rent/car split by income, the rest 50/50.
    split = c.owner === "shared" ? (/rent|vehicle|car\b|mortgage/i.test(c.name || "") ? "income" : "even") : "mine";
    if (avg != null) avg = avg / 2; // household benchmark -> per person
  }
  return {
    id: typeof c.id === "string" && c.id ? c.id : newId(),
    name: typeof c.name === "string" ? c.name : "Untitled",
    amount: nonNeg(c.amount),
    freq: FREQS[c.freq] ? c.freq : "monthly",
    type: CATEGORY_TYPES[c.type] ? c.type : "variable",
    split: split || "mine",
    group: GROUPS.includes(c.group) ? c.group : "Other",
    avg,
  };
}

// Accepts a holdings:v1 payload or an old holdings JSON export and returns the current holdings shape.
function normalizeHoldings(d) {
  const h = freshHoldings();
  if (!isObj(d)) return h;
  for (const k of ["balances", "contribs", "targets", "roomUsed"]) if (isObj(d[k])) h[k] = d[k];
  h.allocPct = cleanPcts(d.allocPct); // legacy single plan — becomes Stage 1 if there are no stages
  h.stagesStart = typeof d.stagesStart === "string" && MONTH_KEY_RE.test(d.stagesStart) ? d.stagesStart : currentMonthKey();
  h.stages = Array.isArray(d.stages) ? d.stages.filter(isObj).map(normalizeStage) : [];
  if (!h.stages.length) h.stages = [{ id: newId("st"), name: "Stage 1", months: null, allocPct: { ...h.allocPct } }];
  if (typeof d.goal === "number") h.goal = d.goal;
  // h.household (the old "×2 for partner" toggle) stays false: balances are yours.
  if (Array.isArray(d.snapshots)) h.snapshots = d.snapshots;
  if (Array.isArray(d.goals)) h.goals = d.goals;
  else if (typeof d.goal === "number") h.goals = [{ name: "Retirement", target: d.goal, accounts: ["RRSP", "TFSA"], deadline: null }];
  if (Array.isArray(d.incomeSources)) h.incomeSources = d.incomeSources;
  else if (typeof d.grossSalary === "number") h.incomeSources = [{ name: "Salary", annual: d.grossSalary, type: "salary" }];
  return h;
}

function normalizeState(d) {
  const s = defaultState();
  if (!isObj(d)) return s;

  if (isObj(d.household)) {
    s.household = normalizeHousehold(d.household);
  } else if (typeof d.grossSalary === "number") {
    // v2 migration: the old model assumed both partners earned the slider salary.
    s.household = defaultHousehold(nonNeg(d.grossSalary));
  }

  if (Array.isArray(d.categories)) {
    s.categories = d.categories.filter(isObj).map(normalizeCategory);
  } else {
    // v2 migration: rebuild the Toronto categories for this household and carry over
    // any slider adjustments (old values were one partner's share).
    s.categories = buildTemplateCategories(s.household.people, isObj(d.overrides) ? d.overrides : {});
  }

  if (isObj(d.settings) && typeof d.settings.showBenchmark === "boolean") s.settings.showBenchmark = d.settings.showBenchmark;
  if (Array.isArray(d.transactions)) {
    s.transactions = d.transactions.filter(isObj).map(normalizeTransaction);
  } else if (Array.isArray(d.expenses)) {
    // v2/v3 migration: old expenses used fixed labels like "Dining Out"; link them to categories.
    s.transactions = migrateExpenses(d.expenses, s.categories);
  }
  if (Array.isArray(d.rules)) {
    s.rules = d.rules
      .filter((r) => isObj(r) && typeof r.match === "string" && r.match && typeof r.categoryId === "string")
      .map((r) => ({ id: typeof r.id === "string" ? r.id : newId("r"), match: r.match, categoryId: r.categoryId }));
  }
  s.forecast = normalizeForecast(d.forecast);
  s.holdings = normalizeHoldings(d.holdings);
  // Older saves stored fixed $/month contributions; turn them into % of today's leftover
  // so the dollars stay the same now and then follow the budget.
  const h = s.holdings;
  if (Object.keys(h.allocPct).length === 0 && Object.values(h.contribs).some((v) => Number(v) > 0)) {
    const leftover = buildBudget(s.household, s.categories, false).leftover;
    if (leftover > 0) {
      for (const [k, v] of Object.entries(h.contribs)) {
        if (Number(v) > 0) h.allocPct[k] = Math.min(100, Math.round((Number(v) / leftover) * 1000) / 10);
      }
      if (!(isObj(d.holdings) && Array.isArray(d.holdings.stages))) h.stages[0].allocPct = { ...h.allocPct };
    }
  }
  return s;
}

// ---- Savings stages ----
// Savings plans that run back to back from `stagesStart`, each with its own % split of
// your leftover — e.g. fill the emergency fund for 12 months, then switch to investing.
// The last stage never ends.

const monthsBetween = (a, b) => {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
};
const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function cleanPcts(obj) {
  const out = {};
  if (isObj(obj)) for (const [k, v] of Object.entries(obj)) if (Number(v) > 0) out[k] = Math.min(100, Math.round(Number(v) * 10) / 10);
  return out;
}

function normalizeStage(s, i) {
  const months = Math.round(Number(s.months));
  return {
    id: typeof s.id === "string" && s.id ? s.id : newId("st"),
    name: typeof s.name === "string" && s.name.trim() ? s.name : `Stage ${i + 1}`,
    months: months >= 1 && months <= 600 ? months : null,
    allocPct: cleanPcts(s.allocPct),
  };
}

// Index of the stage running in month `key`.
function stageIndexAt(h, key) {
  const stages = h.stages || [];
  if (stages.length <= 1) return 0;
  let offset = monthsBetween(h.stagesStart || key, key);
  if (offset < 0) return 0;
  for (let i = 0; i < stages.length - 1; i++) {
    const m = stages[i].months || 0;
    if (offset < m) return i;
    offset -= m;
  }
  return stages.length - 1;
}

// First and last month of stage `i` (end is null for the last, ongoing stage).
function stageRange(h, i) {
  const before = h.stages.slice(0, i).reduce((s, st) => s + (st.months || 0), 0);
  const start = shiftMonth(h.stagesStart, before);
  const last = i === h.stages.length - 1;
  return { start, end: last ? null : shiftMonth(start, Math.max(1, h.stages[i].months || 1) - 1) };
}

const allocPctAt = (h, key = currentMonthKey()) => (h.stages?.[stageIndexAt(h, key)]?.allocPct) || h.allocPct || {};

// Monthly $ into one account in month `key`: that stage's % of your leftover
// (nothing if there's no leftover).
const allocAmount = (holdings, name, leftover, key = currentMonthKey()) =>
  (Math.max(0, leftover) * (allocPctAt(holdings, key)[name] ?? 0)) / 100;

// Month-by-month value of every account: grows at its monthly rate, plus whatever the
// stage running that month puts in. points[m] = { value, paid } after m months.
function projectAccounts(holdings, leftover, rateOf, months, startKey = currentMonthKey()) {
  return LEFTOVER_OPTIONS.map((o) => {
    const r = rateOf(o) / 12;
    let value = holdings.balances[o.name] ?? 0;
    let paid = value;
    const points = [{ value, paid }];
    for (let m = 1; m <= months; m++) {
      const c = allocAmount(holdings, o.name, leftover, shiftMonth(startKey, m));
      value = value * (1 + r) + c;
      paid += c;
      points.push({ value, paid });
    }
    return { opt: o, points };
  });
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_HOLDINGS_KEY);
    if (legacy) return { ...defaultState(), holdings: normalizeHoldings(JSON.parse(legacy)) };
  } catch {
    /* corrupt or unavailable storage — fall through to defaults */
  }
  return defaultState();
}

function writeState(state) {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

// Returns [state, setState, saveStatus]. Changes are saved ~400ms after they stop,
// and flushed immediately if the app is backgrounded or closed.
function useStore() {
  const [state, setState] = useState(loadState);
  const [saveStatus, setSaveStatus] = useState("saved"); // "saved" | "pending" | "error"
  const stateRef = useRef(state);
  stateRef.current = state;
  const firstRun = useRef(true);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setSaveStatus("pending");
    const t = setTimeout(() => {
      try {
        writeState(state);
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
      }
    }, 400);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => {
    const flush = () => {
      try {
        writeState(stateRef.current);
      } catch {
        /* surfaced via saveStatus on the next debounced write */
      }
    };
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  return [state, setState, saveStatus];
}

// A useState-style setter for one key of an object owned by a parent setter.
function keySetter(setParent, key) {
  return (v) => setParent((p) => ({ ...p, [key]: typeof v === "function" ? v(p[key]) : v }));
}

function downloadFile(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Local calendar date (toISOString would give the UTC date, which is "tomorrow" on a Toronto evening).
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const TAB_KEY = "budget-telemetry:tab";
const TABS = [
  { id: "home", label: "Home", icon: "⌂" },
  { id: "budget", label: "Budget", icon: "▦" },
  { id: "spending", label: "Spending", icon: "≡" },
  { id: "forecast", label: "Forecast", icon: "∿" },
  { id: "savings", label: "Savings", icon: "↗" },
  { id: "settings", label: "Settings", icon: "⚙" },
];

function BudgetVoronoi() {
  const [store, setStore, saveStatus] = useStore();
  const { household, categories, settings, transactions, rules, forecast, holdings } = store;
  const setForecast = keySetter(setStore, "forecast");
  const setHousehold = keySetter(setStore, "household");
  const setCategories = keySetter(setStore, "categories");
  const setSettings = keySetter(setStore, "settings");
  const showBenchmark = settings.showBenchmark;
  const setTransactions = keySetter(setStore, "transactions");
  const setRules = keySetter(setStore, "rules");
  const setHoldings = keySetter(setStore, "holdings");

  // Full backup of everything (budget, spending, rules, holdings).
  const exportBackup = () =>
    downloadFile(
      `budget-telemetry-backup_${todayISO()}.json`,
      JSON.stringify({ app: "budget-telemetry", exportedAt: new Date().toISOString(), ...store }, null, 2),
      "application/json"
    );

  // Restores a full backup, or an older holdings-only export. Returns true on success.
  const importBackup = async (file) => {
    try {
      const data = JSON.parse(await file.text());
      if (isObj(data) && (data.app === "budget-telemetry" || isObj(data.holdings))) {
        setStore(normalizeState(data));
        return true;
      }
      if (isObj(data) && data.balances !== undefined && data.contribs !== undefined) {
        setHoldings(normalizeHoldings(data));
        return true;
      }
    } catch {
      /* fall through */
    }
    return false;
  };

  const budget = useMemo(() => buildBudget(household, categories, showBenchmark), [household, categories, showBenchmark]);
  const targetValues = useMemo(() => budget.categories.map((d) => d.value), [budget]);
  const animatedValues = useAnimatedValues(targetValues);
  const animatedLeftover = useAnimatedNumber(budget.leftover);

  // Highlighted category: follows the mouse on desktop, and toggles on tap so it
  // also works on touch screens.
  const [hovered, setHovered] = useState(null);
  const toggleHighlight = (name) => setHovered((h) => (h === name ? null : name));

  // Tab navigation. The tab lives in the URL hash (#budget, #savings…) so the phone's
  // back button steps between tabs; the last tab used is remembered for next launch.
  const isTab = (t) => TABS.some((x) => x.id === t);
  const [tab, setTab] = useState(() => {
    const fromHash = window.location.hash.slice(1);
    if (isTab(fromHash)) return fromHash;
    try {
      const t = localStorage.getItem(TAB_KEY);
      return isTab(t) ? t : "home";
    } catch {
      return "home";
    }
  });
  useEffect(() => {
    const onHash = () => {
      const t = window.location.hash.slice(1);
      if (isTab(t)) {
        setTab(t);
        window.scrollTo({ top: 0, behavior: "auto" });
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* not critical */
    }
  }, [tab]);
  const goTo = (t) => {
    if (t === tab) return;
    window.location.hash = t; // triggers hashchange -> setTab, and adds a history entry
  };

  // "What-if" snapshot: freeze the current numbers, then compare against whatever
  // the sliders are changed to afterward.
  const [snapshot, setSnapshot] = useState(null);
  const takeSnapshot = () =>
    setSnapshot({
      grossTotal: budget.grossTotal,
      monthlyNet: budget.monthlyNet,
      expenseTotal: budget.expenseTotal,
      leftover: budget.leftover,
    });
  const clearSnapshot = () => setSnapshot(null);

  const nodes = useMemo(() => {
    // While a category is being added/removed the animated array briefly has the old
    // length; use the real values for that frame so the layout never sees gaps.
    const synced = animatedValues.length === budget.categories.length;
    const values = budget.categories.map((d, i) => (synced ? animatedValues[i] : d.value));
    const rects = buildTreemap(values);
    return budget.categories.map((d, i) => ({
      ...d,
      value: values[i],
      key: d.id,
      gradId: `grad-${i}`,
      color: colorFor(d),
      rect: rects[i],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animatedValues, budget]);

  return (
    <div
      style={{
        minHeight: "100vh",
        width: "100%",
        position: "relative",
        overflow: "hidden",
        background: "#05070A",
        color: "#E7ECF2",
        fontFamily: "'Sora', -apple-system, sans-serif",
        boxSizing: "border-box",
      }}
      className="app-shell"
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Sora:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');
        * { box-sizing: border-box; }
        .display { font-family: 'Space Grotesk', sans-serif; }
        .mono { font-family: 'JetBrains Mono', monospace; }
        .legend-row { transition: background 0.15s ease, transform 0.15s ease; }
        .legend-row:hover, .legend-row.is-active { background: rgba(51,214,255,0.07); }
        .cell-rect { transition: filter 0.18s ease, opacity 0.18s ease; }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        .fade-up { animation: fadeUp 0.5s ease both; }
        @keyframes scanSweep { 0% { transform: translateY(-10%); opacity: 0; } 8% { opacity: 0.5; } 92% { opacity: 0.5; } 100% { transform: translateY(110vh); opacity: 0; } }
        @keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

        /* ---- Layout shell: top tab bar on desktop, bottom tab bar on phones ---- */
        .app-shell { padding: 0 20px 60px; }
        .tabbar {
          position: sticky; top: 0; z-index: 40;
          display: flex; gap: 4px; justify-content: center;
          margin: 0 -20px 28px; padding: 10px 20px;
          background: rgba(5,7,10,0.88); backdrop-filter: blur(8px);
          border-bottom: 1px solid rgba(51,214,255,0.18);
        }
        .tab-btn {
          display: flex; align-items: center; justify-content: center; gap: 8px;
          min-height: 44px; padding: 0 18px;
          background: transparent; border: 1px solid transparent; border-radius: 3px;
          color: #9AA6BA; font: 500 14px 'Sora', sans-serif; cursor: pointer;
        }
        .tab-btn:hover { color: #E7ECF2; background: rgba(51,214,255,0.06); }
        .tab-btn[aria-current="page"] { color: ${ACCENT}; background: rgba(51,214,255,0.1); border-color: rgba(51,214,255,0.35); }
        .tab-icon { font-size: 16px; line-height: 1; }
        .tab-btn:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible {
          outline: 2px solid ${ACCENT}; outline-offset: 2px;
        }
        @media (max-width: 720px) {
          .app-shell { padding: 20px 16px calc(96px + env(safe-area-inset-bottom)); }
          .tabbar {
            position: fixed; top: auto; bottom: 0; left: 0; right: 0; margin: 0;
            padding: 6px 6px calc(6px + env(safe-area-inset-bottom));
            border-bottom: none; border-top: 1px solid rgba(51,214,255,0.22);
            justify-content: space-around;
          }
          .tab-btn { flex: 1; flex-direction: column; gap: 3px; min-height: 54px; padding: 0 4px; font-size: 12px; }
          .tab-icon { font-size: 18px; }
        }

        .text-btn {
          display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px;
          font: 600 14px 'Sora', sans-serif; color: ${ACCENT};
          background: rgba(51,214,255,0.1); border: 1px solid rgba(51,214,255,0.4); border-radius: 3px; cursor: pointer;
        }
        .text-btn:hover { background: rgba(51,214,255,0.16); }
        .text-btn.danger { color: ${RED}; background: rgba(255,84,112,0.08); border-color: rgba(255,84,112,0.4); }

        /* Respect the OS "reduce motion" setting: no ambient or page animations. */
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
        }

        @keyframes pageFade { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
        .page-fade { animation: pageFade 0.4s ease both; }
        .salary-slider { -webkit-appearance: none; appearance: none; width: 100%; height: 6px; border-radius: 999px; outline: none; cursor: pointer; }
        .salary-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 22px; height: 22px; border-radius: 50%; background: #E7ECF2; border: 3px solid ${ACCENT}; box-shadow: 0 2px 8px rgba(0,0,0,0.4); cursor: pointer; margin-top: -8px; }
        .salary-slider::-moz-range-thumb { width: 22px; height: 22px; border-radius: 50%; background: #E7ECF2; border: 3px solid ${ACCENT}; box-shadow: 0 2px 8px rgba(0,0,0,0.4); cursor: pointer; }
        .salary-slider::-webkit-slider-runnable-track { height: 6px; border-radius: 999px; }
        .salary-slider::-moz-range-track { height: 6px; border-radius: 999px; }

        .cat-slider { -webkit-appearance: none; appearance: none; flex: 1; height: 8px; border-radius: 999px; outline: none; cursor: pointer; touch-action: none; }
        .cat-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 24px; height: 24px; border-radius: 50%; background: #E7ECF2; border: 3px solid var(--thumb-color, ${ACCENT}); box-shadow: 0 1px 6px rgba(0,0,0,0.5); cursor: pointer; margin-top: -8px; }
        .cat-slider::-moz-range-thumb { width: 24px; height: 24px; border-radius: 50%; background: #E7ECF2; border: 3px solid var(--thumb-color, ${ACCENT}); box-shadow: 0 1px 6px rgba(0,0,0,0.5); cursor: pointer; }
        .cat-slider::-webkit-slider-runnable-track { height: 8px; border-radius: 999px; }
        .cat-slider::-moz-range-track { height: 8px; border-radius: 999px; }
        .reset-btn { min-width: 44px; min-height: 44px; display: flex; align-items: center; justify-content: center; font-size: 15px !important; }
        .alloc-input {
          flex: 1;
          min-width: 0;
          background: rgba(0,0,0,0.35);
          border: 1px solid rgba(51,214,255,0.3);
          border-radius: 2px;
          color: #E7ECF2;
          font-size: 13px;
          font-weight: 600;
          padding: 7px 9px;
          outline: none;
        }
        .alloc-input:focus { border-color: ${ACCENT}; box-shadow: 0 0 0 2px rgba(51,214,255,0.15); }
        .alloc-input::-webkit-outer-spin-button, .alloc-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .alloc-input[type=number] { -moz-appearance: textfield; }
        .quick-input {
          width: 100%; min-height: 40px; padding: 6px; text-align: right;
          font-size: 14px; color: #E7ECF2;
          background: rgba(51,214,255,0.05); border: 1px solid rgba(51,214,255,0.18); border-radius: 2px;
          -moz-appearance: textfield;
        }
        .quick-input::-webkit-outer-spin-button, .quick-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .quick-input:focus { border-color: ${ACCENT}; outline: none; box-shadow: 0 0 0 2px rgba(51,214,255,0.15); }

        /* ---- Budget editor ---- */
        .panel { position: relative; background: rgba(51,214,255,0.035); border: 1px solid rgba(51,214,255,0.16); border-radius: 3px; padding: 18px 16px; }
        .panel-title { font-size: 15px; font-weight: 600; color: #E7ECF2; margin-bottom: 12px; }
        .sub-card { background: rgba(0,0,0,0.25); border: 1px solid rgba(51,214,255,0.12); border-radius: 3px; padding: 14px; min-width: 0; }
        .name-input {
          width: 100%; margin-bottom: 10px; padding: 4px 0; background: transparent; border: none;
          border-bottom: 1px dashed rgba(51,214,255,0.3); color: #E7ECF2; font: 600 17px 'Space Grotesk', sans-serif;
        }
        .name-input:focus { outline: none; border-bottom-color: ${ACCENT}; }
        .field-label { display: block; font-size: 12.5px; color: #9AA6BA; margin: 8px 0 5px; }
        .field-input, .row-input {
          background: rgba(0,0,0,0.35); border: 1px solid rgba(51,214,255,0.25); border-radius: 2px; color: #E7ECF2;
          font-size: 14px; padding: 8px 10px; min-height: 42px; width: 100%; min-width: 0;
        }
        .row-input { width: 92px; flex-shrink: 0; text-align: right; padding: 6px 8px; min-height: 40px; }
        select.field-input { cursor: pointer; }
        .field-input:focus, .row-input:focus { outline: none; border-color: ${ACCENT}; box-shadow: 0 0 0 2px rgba(51,214,255,0.15); }
        .field-input[type=number]::-webkit-inner-spin-button, .row-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .field-input[type=number], .row-input { -moz-appearance: textfield; }
        .link-btn { background: none; border: none; padding: 10px 0 0; color: ${ACCENT}; font-size: 13px; cursor: pointer; text-align: left; min-height: 36px; }
        .link-btn:hover { text-decoration: underline; }
        .icon-btn {
          width: 40px; height: 40px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
          background: rgba(51,214,255,0.06); border: 1px solid rgba(51,214,255,0.25); border-radius: 3px; color: ${ACCENT}; font-size: 16px; cursor: pointer;
        }
        .seg { display: inline-flex; border: 1px solid rgba(51,214,255,0.3); border-radius: 3px; overflow: hidden; }
        .seg button { min-height: 40px; padding: 0 14px; background: transparent; border: none; color: #9AA6BA; font: 500 13px 'Sora', sans-serif; cursor: pointer; }
        .seg button[aria-pressed="true"] { background: rgba(51,214,255,0.16); color: ${ACCENT}; }
        .check-row { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; font-size: 13.5px; color: #E7ECF2; cursor: pointer; }
        .check-row input { width: 18px; height: 18px; accent-color: ${ACCENT}; cursor: pointer; }
        .editor { margin: 10px 0 4px 18px; padding: 12px; background: rgba(0,0,0,0.3); border: 1px solid rgba(51,214,255,0.2); border-radius: 3px; }
        .editor-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr)); gap: 0 12px; }
        .text-btn:disabled { opacity: 0.35; cursor: default; }
        .stage-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: stretch; margin: 4px 0 10px; }
        .stage-chip {
          display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-height: 48px; padding: 6px 12px;
          background: rgba(0,0,0,0.25); border: 1px solid rgba(51,214,255,0.2); border-radius: 3px; color: #B9C4D6; cursor: pointer; text-align: left; font: inherit;
        }
        .stage-chip[aria-selected="true"] { border-color: ${ACCENT}; background: rgba(51,214,255,0.12); color: #E7ECF2; }
        .stage-chip-name { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; }
        .stage-chip-when { font-size: 12px; color: #8E9AAD; }
        .badge.now { color: ${GREEN}; border-color: rgba(61,255,176,0.45); font-weight: 600; }
        .stage-editor { padding: 10px 12px 12px; margin-bottom: 12px; background: rgba(0,0,0,0.25); border: 1px solid rgba(51,214,255,0.15); border-radius: 3px; }
        .pct-wrap { position: relative; }
        .pct-wrap .quick-input { padding-right: 22px; }
        .pct-wrap > span { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); color: #8E9AAD; font-size: 13px; pointer-events: none; }
        .cat-name {
          flex: 1; min-width: 0; font-size: 14px; line-height: 1.25; overflow-wrap: anywhere;
          display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
        }
        .share-banner { margin-top: 14px; padding: 10px 12px; font-size: 13.5px; line-height: 1.55; color: #B9C4D6; background: rgba(51,214,255,0.06); border-left: 3px solid ${ACCENT}; border-radius: 2px; }
        .share-banner strong { color: ${ACCENT}; }
        .text-btn.primary { background: ${ACCENT}; color: #04121A; border-color: ${ACCENT}; }
        .text-btn.primary:hover { background: #5FE0FF; }
        .app-shell { color-scheme: dark; }

        /* ---- Spending ---- */
        .qa-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr)); gap: 0 12px; }
        .bar { position: relative; height: 8px; margin: 6px 0 4px; background: rgba(51,214,255,0.12); border-radius: 999px; overflow: hidden; }
        .bar-fill { height: 100%; border-radius: 999px; transition: width 0.4s ease; }
        .pace-mark { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: #E7ECF2; opacity: 0.7; }
        .progress-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); gap: 4px 18px; }
        .progress-row {
          display: block; width: 100%; text-align: left; padding: 8px 6px; border-radius: 3px; cursor: pointer;
          background: transparent; border: 1px solid transparent; color: inherit; font: inherit;
        }
        .progress-row:hover, .progress-row.is-active { background: rgba(51,214,255,0.07); border-color: rgba(51,214,255,0.25); }
        .month-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 14px; }
        .filter-row { display: grid; grid-template-columns: 3fr 2fr; gap: 8px; }
        @media (max-width: 640px) { .filter-row { grid-template-columns: 1fr; } }
        .tx-row { border-bottom: 1px solid rgba(51,214,255,0.08); }
        .tx-row.is-open { background: rgba(51,214,255,0.05); }
        .tx-main {
          display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 6px 4px;
          background: none; border: none; color: inherit; text-align: left; cursor: pointer; font: inherit;
        }
        .tx-date { width: 52px; flex-shrink: 0; font-size: 12.5px; color: #8E9AAD; }
        .tx-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
        .tx-desc { font-size: 14px; color: #E7ECF2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .tx-meta { font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .tx-amt { font-size: 14px; font-weight: 600; flex-shrink: 0; }
        .toast {
          position: fixed; left: 50%; transform: translateX(-50%); bottom: 24px; z-index: 60;
          display: flex; align-items: center; gap: 14px; max-width: calc(100vw - 32px);
          padding: 12px 16px; background: #0D141C; border: 1px solid rgba(51,214,255,0.4); border-radius: 4px;
          box-shadow: 0 8px 30px rgba(0,0,0,0.6); font-size: 14px; color: #E7ECF2;
        }
        @media (max-width: 720px) { .toast { bottom: calc(84px + env(safe-area-inset-bottom)); } }
        .overview-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: 16px; align-items: start; }
        .overview-grid > form { margin-bottom: 0 !important; }

        /* ---- Forecast ---- */
        .month-detail { margin-top: 12px; min-height: 64px; font-size: 13.5px; line-height: 1.5; padding: 10px 12px; background: rgba(0,0,0,0.25); border: 1px solid rgba(51,214,255,0.12); border-radius: 3px; }
        .nw-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 45%), 1fr)); gap: 10px; }
        .nw-cell { padding: 10px 12px; background: rgba(0,0,0,0.25); border: 1px solid rgba(51,214,255,0.12); border-radius: 3px; min-width: 0; }
        @media (max-width: 400px) { .tab-btn { font-size: 11px; padding: 0 1px; } }

        /* ---- Import dialog ---- */
        .modal-backdrop {
          position: fixed; inset: 0; z-index: 80; background: rgba(2,3,5,0.8); backdrop-filter: blur(3px);
          display: flex; align-items: flex-start; justify-content: center; padding: 24px 16px; overflow-y: auto;
        }
        .modal {
          position: relative; width: 100%; max-width: 820px; background: #0A0D13;
          border: 1px solid rgba(51,214,255,0.3); border-radius: 4px; padding: 18px;
        }
        @media (max-width: 720px) { .modal-backdrop { padding: 0; } .modal { min-height: 100%; border-radius: 0; border: none; } }
        .steps { display: flex; gap: 6px; list-style: none; padding: 0; margin: 4px 0 16px; counter-reset: step; flex-wrap: wrap; }
        .steps li { counter-increment: step; font-size: 12.5px; color: #8E9AAD; padding: 4px 10px; border: 1px solid rgba(51,214,255,0.15); border-radius: 999px; }
        .steps li::before { content: counter(step) ". "; }
        .steps li[aria-current="step"] { color: ${ACCENT}; border-color: rgba(51,214,255,0.5); background: rgba(51,214,255,0.08); }
        .preview { border: 1px solid rgba(51,214,255,0.15); border-radius: 3px; }
        .preview-row { display: grid; grid-template-columns: 96px 1fr auto; gap: 10px; padding: 8px 10px; font-size: 13px; border-bottom: 1px solid rgba(51,214,255,0.08); }
        .preview-desc { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .review-list { max-height: 55vh; overflow-y: auto; border: 1px solid rgba(51,214,255,0.15); border-radius: 3px; }
        @media (max-width: 720px) { .review-list { max-height: none; } }
        .review-row { display: grid; grid-template-columns: 28px 1fr; gap: 6px; align-items: start; padding: 10px; border-bottom: 1px solid rgba(51,214,255,0.08); }
        .review-row input[type=checkbox] { width: 18px; height: 18px; margin-top: 2px; accent-color: ${ACCENT}; }
        .review-row.is-off { opacity: 0.5; }
        .review-select { width: auto; min-height: 36px; padding: 4px 8px; font-size: 13px; margin-left: auto; max-width: 100%; }
        .badge { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; border: 1px solid rgba(51,214,255,0.3); color: #9AA6BA; }
        .badge.warn { color: #FFC145; border-color: rgba(255,193,69,0.5); }
        .badge.in { color: ${GREEN}; border-color: rgba(61,255,176,0.4); }
        @media (max-width: 420px) {
          .row-input { width: 78px; }
          .editor { margin-left: 0; }
        }
      `}</style>

      {/* Fine instrument grid */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(51,214,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(51,214,255,0.05) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
          pointerEvents: "none",
        }}
      />
      {/* Slow vertical scan sweep — the signature ambient touch */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          height: 140,
          background: "linear-gradient(to bottom, transparent, rgba(51,214,255,0.05), transparent)",
          animation: "scanSweep 9s linear infinite",
          pointerEvents: "none",
        }}
      />
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 1, background: "linear-gradient(90deg, transparent, rgba(51,214,255,0.5), transparent)", pointerEvents: "none" }} />

      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tab-btn"
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => goTo(t.id)}
          >
            <span className="tab-icon" aria-hidden="true">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "budget" && (
      <div className="page-fade" style={{ maxWidth: 1120, margin: "0 auto", position: "relative" }}>
        <PageHeader
          eyebrow="Monthly plan"
          saveStatus={saveStatus}
          title={
            <>
              <span style={{ color: budget.leftover >= 0 ? ACCENT : RED, textShadow: `0 0 24px rgba(51,214,255,0.35)` }}>
                {fmt(animatedLeftover)}
              </span>{" "}
              {budget.leftover >= 0 ? "left over each month" : "short each month"}
            </>
          }
          subtitle={`From your ${fmt(budget.monthlyNet)}/month take-home pay, minus ${fmt(budget.expenseTotal)} — your share of planned spending.`}
        />

        <IncomePanel household={household} setHousehold={setHousehold} budget={budget} />

        <div className="fade-up" style={{ marginBottom: 20 }}>
          {!snapshot ? (
            <button
              type="button"
              onClick={takeSnapshot}
              className="text-btn"
              title="Freeze today's numbers, then change incomes or categories to compare"
            >
              Compare a what-if
            </button>
          ) : (
            <div className="panel" style={{ maxWidth: 640 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 }}>
                <span style={{ fontSize: 14, color: "#B9C4D6" }}>
                  What-if comparison <span style={{ color: "#8391A6", fontSize: 13 }}>— change any number to see the difference</span>
                </span>
                <button
                  type="button"
                  onClick={clearSnapshot}
                  style={{ fontSize: 13, color: "#9AA6BA", background: "none", border: "none", cursor: "pointer", minHeight: 44, padding: "0 8px", flexShrink: 0 }}
                >
                  ✕ Clear
                </button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: "6px 14px", fontSize: 13.5 }}>
                <span style={{ color: "#8391A6" }} />
                <span style={{ color: "#8391A6", textAlign: "right" }}>Then</span>
                <span style={{ color: "#8391A6", textAlign: "right" }}>Now</span>
                <span style={{ color: "#8391A6", textAlign: "right" }}>Δ</span>
                <CompareRow label="Your salary" then={snapshot.grossTotal} now={budget.grossTotal} />
                <CompareRow label="Take-home / month" then={snapshot.monthlyNet} now={budget.monthlyNet} />
                <CompareRow label="Your spending / month" then={snapshot.expenseTotal} now={budget.expenseTotal} invert />
                <CompareRow label="Left over / month" then={snapshot.leftover} now={budget.leftover} />
              </div>
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 12, marginBottom: 24, flexWrap: "wrap", alignItems: "center" }} className="fade-up">
          <label className="check-row">
            <input
              type="checkbox"
              checked={showBenchmark}
              onChange={(e) => setSettings((s) => ({ ...s, showBenchmark: e.target.checked }))}
            />
            Compare with Toronto averages
          </label>
          {showBenchmark ? (
            <>
              <LegendChip color={GREEN} label="▼ Below average" />
              <LegendChip color={RED} label="▲ Above average" />
              <LegendChip color={NEUTRAL} label="About average / no comparison" />
            </>
          ) : (
            GROUPS.map((g) => <LegendChip key={g} color={GROUP_COLORS[g]} label={g} />)
          )}
        </div>

        <div style={{ display: "flex", gap: 32, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div className="fade-up" style={{ position: "relative", flex: "1 1 460px", minWidth: 0, background: "rgba(51,214,255,0.02)", border: "1px solid rgba(51,214,255,0.16)", borderRadius: 3, padding: 16 }}>
            <CornerBrackets />
            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} style={{ width: "100%", height: "auto", display: "block" }}>
              <defs>
                {nodes.map((n) => (
                  <radialGradient key={n.gradId} id={n.gradId} cx="35%" cy="30%" r="80%">
                    <stop offset="0%" stopColor={d3.color(n.color).brighter(0.7)} />
                    <stop offset="100%" stopColor={n.color} />
                  </radialGradient>
                ))}
              </defs>

              {nodes.map((n) => {
                if (!n.rect) return null;
                const w = Math.max(0, n.rect.x1 - n.rect.x0);
                const h = Math.max(0, n.rect.y1 - n.rect.y0);
                const active = hovered === n.id;
                return (
                  <rect
                    key={n.key}
                    className="cell-rect"
                    x={n.rect.x0}
                    y={n.rect.y0}
                    width={w}
                    height={h}
                    rx={1.5}
                    fill={`url(#${n.gradId})`}
                    opacity={active ? 1 : 0.9}
                    stroke="#05070A"
                    strokeWidth={2}
                    style={{ cursor: "pointer", filter: active ? "brightness(1.12) saturate(1.1)" : "none" }}
                    onMouseEnter={() => setHovered(n.id)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => toggleHighlight(n.id)}
                  >
                    <title>{`${n.name}: ${fmt(n.value)}/month`}</title>
                  </rect>
                );
              })}

              {nodes.map((n) => {
                if (!n.rect) return null;
                const w = n.rect.x1 - n.rect.x0;
                const h = n.rect.y1 - n.rect.y0;
                const cx = n.rect.x0 + w / 2;
                const cy = n.rect.y0 + h / 2;
                // Fit labels to the tile: try the full name, then its first word, at a
                // normal then a small size; drop the name (or everything) if nothing fits.
                // Anything hidden is still readable via the detail line below the chart.
                const fits = (text, fs, charW) => text.length * fs * charW <= w - 10;
                const value = fmt(n.value);
                const shortName = n.name.split(/[\s(/&]/)[0];
                let fontSize = Math.min(w, h) > 90 ? 15 : 13;
                let label = [n.name, shortName].find((t) => t && fits(t, fontSize, 0.6));
                if (!label && shortName && fits(shortName, 11, 0.6)) {
                  fontSize = 11;
                  label = shortName;
                }
                if (h < fontSize * 2 + 12) label = null; // no room for two lines
                const showValue = fits(value, fontSize, 0.62) && h > fontSize + 6;
                if (!showValue) return null;
                if (!label) {
                  return (
                    <text key={`label-${n.key}`} x={cx} y={cy + fontSize * 0.35} textAnchor="middle" fontSize={fontSize} fontWeight={700} className="mono" fill="#05070A" style={{ pointerEvents: "none" }}>
                      {value}
                    </text>
                  );
                }
                return (
                  <g key={`label-${n.key}`} style={{ pointerEvents: "none" }}>
                    <text x={cx} y={cy - 3} textAnchor="middle" fontSize={fontSize} fontWeight={700} fill="#05070A">
                      {label}
                    </text>
                    <text x={cx} y={cy + fontSize + 1} textAnchor="middle" fontSize={fontSize} className="mono" fill="#05070A">
                      {value}
                    </text>
                  </g>
                );
              })}
            </svg>
            <CategoryDetail
              category={budget.categories.find((c) => c.id === hovered)}
              monthlyNet={budget.monthlyNet}
            />
          </div>

          <CategoryLedger
            budget={budget}
            setCategories={setCategories}
            hovered={hovered}
            setHovered={setHovered}
            goTo={goTo}
          />
        </div>

      </div>
      )}

      {tab === "home" && (
        <OverviewPage
          transactions={transactions}
          setTransactions={setTransactions}
          categories={categories}
          share={budget.share}
          budget={budget}
          goTo={goTo}
          saveStatus={saveStatus}
        />
      )}

      {tab === "spending" && (
        <SpendingPage
          transactions={transactions}
          setTransactions={setTransactions}
          rules={rules}
          setRules={setRules}
          categories={categories}
          share={budget.share}
          saveStatus={saveStatus}
        />
      )}

      {tab === "forecast" && (
        <ForecastPage
          forecast={forecast}
          setForecast={setForecast}
          household={household}
          categories={categories}
          transactions={transactions}
          holdings={holdings}
          saveStatus={saveStatus}
          goTo={goTo}
        />
      )}

      {tab === "savings" && (
        <LeftoverOptionsPage
          leftoverAmount={budget.leftover}
          monthlyExpenses={budget.expenseTotal}
          grossSalary={household.people[0].gross}
          householdGross={budget.grossTotal}
          holdings={holdings}
          setHoldings={setHoldings}
          saveStatus={saveStatus}
        />
      )}

      {tab === "settings" && (
        <SettingsPage
          saveStatus={saveStatus}
          holdings={holdings}
          exportBackup={exportBackup}
          importBackup={importBackup}
          resetAll={() => setStore(defaultState())}
          resetCategories={() => setCategories(buildTemplateCategories(household.people))}
          leftover={budget.leftover}
          rules={rules}
          setRules={setRules}
          categories={categories}
        />
      )}
    </div>
  );
}

// ============================================================
// Holdings model
// Rates: deposit rates reflect 2026 ongoing Canadian HISA levels; market rates
// are long-run historical averages, not forecasts. Bear/base/bull multipliers
// stress-test those assumptions rather than predicting anything.
// ============================================================

const LEFTOVER_OPTIONS = [
  {
    name: "High-Interest Savings (HISA)",
    tag: "LIQUIDITY",
    color: "#3DFFB0",
    rate: 0.03,
    assetClass: "Cash",
    room: null,
    isEmergency: true,
    rateNote: "ongoing 2026 HISA rates run ~2.75–3.5%",
    body:
      "Fully liquid, no lock-in. The natural home for a 3–6 month emergency fund before money goes anywhere else.",
  },
  {
    name: "TFSA",
    tag: "TAX-FREE GROWTH",
    color: "#33D6FF",
    rate: 0.06,
    assetClass: "Equity",
    room: { type: "fixed", lifetime: 109000, annual: 7000 },
    rateNote: "assumes a balanced portfolio held inside the account",
    body:
      "2026 room is $7,000/yr; $109,000 lifetime if eligible since 2009. Growth and withdrawals entirely tax-free.",
  },
  {
    name: "RRSP",
    tag: "TAX-DEFERRED",
    color: "#7C6FF2",
    rate: 0.06,
    assetClass: "Equity",
    room: { type: "income", pct: 0.18, cap: 33810 },
    rateNote: "assumes a balanced portfolio; withdrawals taxed later",
    body:
      "Deducted from this year's taxable income; taxed on withdrawal, ideally at a lower retirement-era rate.",
  },
  {
    name: "FHSA",
    tag: "FIRST HOME",
    color: "#FFC145",
    rate: 0.05,
    assetClass: "Balanced",
    room: { type: "fixed", lifetime: 40000, annual: 8000 },
    rateNote: "shorter horizon usually means a more conservative mix",
    body:
      "$8,000/yr, $40,000 lifetime. Deductible like an RRSP, tax-free out like a TFSA for a qualifying first home.",
  },
  {
    name: "Low-Cost Index/Tracker ETF",
    tag: "LONG-TERM GROWTH",
    color: "#FF5470",
    rate: 0.07,
    assetClass: "Equity",
    room: null,
    rateNote: "long-run global equity average, before inflation",
    body:
      "Broad-market ETFs for long-term growth. Outside a registered account, gains are taxable.",
  },
  {
    name: "Bonds / GICs",
    tag: "DEFENSIVE",
    color: "#5BC8E8",
    rate: 0.035,
    assetClass: "Fixed Income",
    room: null,
    rateNote: "2026 GIC rates run ~2.25–3.85% for 1–5yr terms",
    body:
      "Lower expected return, lower volatility. Ballast that cushions equity drawdowns and funds nearer-term goals.",
  },
  {
    name: "Crypto Assets",
    tag: "HIGH VOLATILITY",
    color: "#FF8A3D",
    rate: 0.1,
    assetClass: "Alternative",
    room: null,
    rateNote: "placeholder only — outcomes range from total loss to many multiples",
    body:
      "No CDIC/CIPF protection. Can't be held directly in a TFSA/RRSP, though Canadian-listed crypto ETFs can.",
  },
  {
    name: "Extra Debt Repayment",
    tag: "GUARANTEED RETURN",
    color: "#7E8CA3",
    rate: 0.1,
    assetClass: "Debt Payoff",
    room: null,
    rateNote: "equals the interest rate avoided; credit cards run ~20%",
    body:
      "A guaranteed return equal to the interest avoided — hard to beat before high-interest debt is cleared.",
  },
];

const HORIZONS = [1, 3, 5, 10];
const ALLOC_MAX = 100000;
const PROJECTION_YEARS = 10;

const SCENARIOS = {
  bear: { label: "BEAR", mult: 0.5, color: "#FF5470" },
  base: { label: "BASE", mult: 1, color: "#33D6FF" },
  bull: { label: "BULL", mult: 1.45, color: "#3DFFB0" },
};

const ASSET_CLASS_COLORS = {
  Equity: "#FF5470",
  "Fixed Income": "#5BC8E8",
  Cash: "#3DFFB0",
  Balanced: "#FFC145",
  Alternative: "#FF8A3D",
  "Debt Payoff": "#7E8CA3",
};
// Rough growth-vs-defensive split used for the risk gauge.
const DEFENSIVE_CLASSES = new Set(["Cash", "Fixed Income", "Debt Payoff"]);

const INFLATION = 0.021;

// Future value of a lump sum plus monthly contributions, compounded monthly.
function projectValue(balance, monthlyContrib, annualRate, years) {
  const r = annualRate / 12;
  const n = years * 12;
  if (Math.abs(r) < 1e-9) return balance + monthlyContrib * n;
  return balance * Math.pow(1 + r, n) + monthlyContrib * ((Math.pow(1 + r, n) - 1) / r);
}

function LeftoverOptionsPage({
  leftoverAmount,
  monthlyExpenses,
  grossSalary, // partner 1's salary — used for RRSP room until accounts get owners
  householdGross,
  holdings,
  setHoldings,
  saveStatus,
}) {
  // Saved data comes from the app-wide store (autosaved); view-only toggles stay local.
  const { balances, roomUsed, goal, snapshots, goals, stages, stagesStart } = holdings;
  const setBalances = keySetter(setHoldings, "balances");
  const setStages = keySetter(setHoldings, "stages");
  const setStagesStart = keySetter(setHoldings, "stagesStart");
  const activeStage = stageIndexAt(holdings, currentMonthKey());
  const [selStage, setSelStage] = useState(activeStage);
  const sel = Math.min(selStage, stages.length - 1);
  const stage = stages[sel];
  const allocPct = stage.allocPct;
  const setAllocPct = (fn) => setStages((ss) => ss.map((s, i) => (i === sel ? { ...s, allocPct: typeof fn === "function" ? fn(s.allocPct) : fn } : s)));
  const updateStage = (patch) => setStages((ss) => ss.map((s, i) => (i === sel ? { ...s, ...patch } : s)));
  const addStage = () => {
    const last = stages[stages.length - 1];
    setStages((ss) => [
      ...ss.map((s, i) => (i === ss.length - 1 && !s.months ? { ...s, months: 12 } : s)),
      { id: newId("st"), name: `Stage ${ss.length + 1}`, months: null, allocPct: { ...last.allocPct } },
    ]);
    setSelStage(stages.length);
  };
  const deleteStage = () => {
    if (stages.length < 2 || !window.confirm(`Delete "${stage.name}"?`)) return;
    setStages((ss) => ss.filter((_, i) => i !== sel));
    setSelStage(Math.max(0, sel - 1));
  };
  const setRoomUsed = keySetter(setHoldings, "roomUsed");
  const setGoal = keySetter(setHoldings, "goal");
  const setSnapshots = keySetter(setHoldings, "snapshots");
  const setGoals = keySetter(setHoldings, "goals");

  const [scenario, setScenario] = useState("base");
  const [realDollars, setRealDollars] = useState(false);
  const [expandedAccount, setExpandedAccount] = useState(null);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const recordSnapshot = () => {
    const newSnapshot = {
      date: new Date().toISOString(),
      balances: { ...balances },
      allocPct: { ...allocPctAt(holdings) },
      leftover: leftoverAmount,
      totalBalance: LEFTOVER_OPTIONS.reduce((s, o) => s + ((balances[o.name] ?? 0) * hhMult), 0),
    };
    setSnapshots([...snapshots, newSnapshot]);
  };

  const addGoal = () => {
    setGoals([...goals, { name: `Goal ${goals.length + 1}`, target: 100000, accounts: ["RRSP"], deadline: null }]);
  };

  const updateGoal = (idx, field, value) => {
    const newGoals = [...goals];
    newGoals[idx] = { ...newGoals[idx], [field]: value };
    setGoals(newGoals);
  };

  const deleteGoal = (idx) => {
    setGoals(goals.filter((_, i) => i !== idx));
  };

  const hhMult = 1; // balances and contributions are yours (the old ×2 partner toggle is gone)
  const num = (raw, max) => Math.min(max, Math.max(0, Number(raw) || 0));
  const setBalance = (k, v) => setBalances((p) => ({ ...p, [k]: num(v, ALLOC_MAX) }));
  const setPct = (k, v) => setAllocPct((p) => ({ ...p, [k]: Math.round(num(v, 100) * 10) / 10 }));
  const setRoom = (k, v) => setRoomUsed((p) => ({ ...p, [k]: num(v, 1000000) }));

  const bal = (o) => (balances[o.name] ?? 0) * hhMult;
  // The table edits the selected stage; "monthly in" figures use the stage running now.
  const pctOf = (o) => allocPct[o.name] ?? 0;
  const stageMo = (o) => (Math.max(0, leftoverAmount) * pctOf(o)) / 100;
  const mo = (o) => allocAmount(holdings, o.name, leftoverAmount);

  const totalBalance = LEFTOVER_OPTIONS.reduce((s, o) => s + bal(o), 0);
  const totalMonthly = LEFTOVER_OPTIONS.reduce((s, o) => s + mo(o), 0);
  const stageMonthly = LEFTOVER_OPTIONS.reduce((s, o) => s + stageMo(o), 0);
  const totalPct = LEFTOVER_OPTIONS.reduce((s, o) => s + pctOf(o), 0);
  // Put whatever isn't assigned yet into one account.
  const assignRest = (name) => setPct(name, Math.max(0, 100 - (totalPct - (allocPct[name] ?? 0))));
  const contribRemaining = leftoverAmount - totalMonthly;
  const scen = SCENARIOS[scenario];
  const effRate = (o) => o.rate * scen.mult;

  // Month-by-month projection (60 years) following your savings stages.
  const proj = projectAccounts(holdings, leftoverAmount, effRate, 720);
  const projOf = (o) => proj.find((a) => a.opt.name === o.name).points;
  const valueAtMonth = (m) => proj.reduce((s, a) => s + a.points[m].value, 0);
  const paidAtMonth = (m) => proj.reduce((s, a) => s + a.points[m].paid, 0);

  const blendedRate =
    totalBalance > 0
      ? LEFTOVER_OPTIONS.reduce((s, o) => s + bal(o) * effRate(o), 0) / totalBalance
      : 0;

  const adjust = (v, years) => (realDollars ? v / Math.pow(1 + INFLATION, years) : v);

  const totalAt = (years) => adjust(valueAtMonth(years * 12), years);

  // ---- Asset class rollup (cuts across accounts) ----
  const byClass = {};
  LEFTOVER_OPTIONS.forEach((o) => {
    byClass[o.assetClass] = (byClass[o.assetClass] ?? 0) + bal(o);
  });
  const classRows = Object.entries(byClass)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  const defensiveTotal = LEFTOVER_OPTIONS.reduce(
    (s, o) => s + (DEFENSIVE_CLASSES.has(o.assetClass) ? bal(o) : 0),
    0
  );
  const growthPct = totalBalance > 0 ? ((totalBalance - defensiveTotal) / totalBalance) * 100 : 0;

  // ---- Emergency fund runway ----
  const emergencyBalance = LEFTOVER_OPTIONS.reduce((s, o) => s + (o.isEmergency ? bal(o) : 0), 0);
  const runwayMonths = monthlyExpenses > 0 ? emergencyBalance / monthlyExpenses : 0;

  // ---- Goal tracking ----
  const goalTarget = goal * hhMult;
  const goalPct = goalTarget > 0 ? Math.min(100, (totalBalance / goalTarget) * 100) : 0;
  const yearsToGoal = (() => {
    if (totalBalance >= goalTarget) return 0;
    for (let m = 6; m <= 720; m += 6) {
      if (valueAtMonth(m) >= goalTarget) return m / 12;
    }
    return null;
  })();

  // ---- Job-loss stress test: emergency accounts after 3 more years of their stages ----
  const emergencyIn3y = proj.filter((a) => a.opt.isEmergency).reduce((s, a) => s + a.points[36].value, 0);
  const jobLossMonths = monthlyExpenses > 0 ? emergencyIn3y / monthlyExpenses : 0;

  // ---- Stacked projection series ----
  const stackSeries = proj
    .map((a) => ({
      name: a.opt.name,
      color: a.opt.color,
      points: Array.from({ length: PROJECTION_YEARS + 1 }, (_, y) => adjust(a.points[y * 12].value, y)),
    }))
    .filter((s) => s.points[PROJECTION_YEARS] > 0);

  const stackMax = Math.max(
    1,
    ...Array.from({ length: PROJECTION_YEARS + 1 }, (_, y) =>
      stackSeries.reduce((s, ser) => s + ser.points[y], 0)
    )
  );

  return (
    <div className="page-fade" style={{ maxWidth: 1120, margin: "0 auto", position: "relative" }}>
      <PageHeader
        eyebrow="Savings & investments"
        saveStatus={saveStatus}
        title={
          <>
            Portfolio worth{" "}
            <span style={{ color: ACCENT, textShadow: `0 0 24px rgba(51,214,255,0.45)` }}>{fmt(totalBalance)}</span>
          </>
        }
        subtitle={`Enter what's in each account and what you add monthly. Your budget leaves ${fmt(leftoverAmount)}/month to put somewhere.`}
      />

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
        <button
          type="button"
          onClick={recordSnapshot}
          className="text-btn"
          title="Save today's balances so you can track progress over time"
        >
          Record today's balances
        </button>
        {snapshots.length > 0 && (
          <button type="button" onClick={() => setShowSnapshots(!showSnapshots)} className="text-btn" aria-expanded={showSnapshots}>
            {showSnapshots ? "Hide" : "Show"} history ({snapshots.length})
          </button>
        )}
        <button type="button" onClick={() => setShowSettings(!showSettings)} className="text-btn" aria-expanded={showSettings}>
          {showSettings ? "Hide" : "Edit"} goals
        </button>
      </div>

      {/* ---- Two-column layout: Input grid + Visualizations ---- */}
      <div style={{ display: "flex", gap: 18, marginBottom: 18, flexWrap: "wrap" }}>
        {/* Left column: Compact input grid */}
        <div style={{ flex: "1 1 100%", minWidth: 0, overflowX: "auto" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(400px, 100%), 1fr))", gap: 14 }}>
            {/* Input Grid Card */}
            <div style={cardStyle}>
              <CornerBrackets size={10} color={ACCENT} />
              <div style={{ fontSize: 15, fontWeight: 600, color: "#E7ECF2", marginBottom: 4 }}>Your accounts</div>
              <div style={{ fontSize: 13, color: "#9AA6BA", marginBottom: 12, lineHeight: 1.4 }}>
                Enter what's in each account, then choose what <strong style={{ color: "#E7ECF2" }}>% of your leftover</strong>{" "}
                ({fmt(Math.max(0, leftoverAmount))}/mo) goes into it — the monthly amount is worked out for you and follows your
                budget. Tap an account name for projections and contribution room.
              </div>
              {leftoverAmount <= 0 && (
                <div role="alert" style={{ fontSize: 13, color: RED, marginBottom: 10 }}>
                  Your budget has no leftover right now, so nothing goes into savings. Adjust it on the Budget tab.
                </div>
              )}

              {/* ---- Savings stages ---- */}
              <div className="stage-bar" role="tablist" aria-label="Savings stages">
                {stages.map((st, i) => {
                  const r = stageRange(holdings, i);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      role="tab"
                      aria-selected={i === sel}
                      className="stage-chip"
                      onClick={() => setSelStage(i)}
                    >
                      <span className="stage-chip-name">
                        {st.name}
                        {i === activeStage && <span className="badge now">Now</span>}
                      </span>
                      <span className="stage-chip-when">
                        {shortMonth(r.start)}
                        {r.end ? ` – ${shortMonth(r.end)}` : " onward"}
                      </span>
                    </button>
                  );
                })}
                <button type="button" className="text-btn" onClick={addStage} title="Add a stage that starts when the last one ends">
                  + Add next stage
                </button>
              </div>

              <div className="stage-editor">
                <div className="editor-grid">
                  <div>
                    <label className="field-label" htmlFor="stage-name">Stage name</label>
                    <input id="stage-name" type="text" className="field-input" value={stage.name} placeholder={`Stage ${sel + 1}`} onChange={(e) => updateStage({ name: e.target.value })} />
                  </div>
                  {sel === 0 && (
                    <div>
                      <label className="field-label" htmlFor="stage-start">Starts</label>
                      <input id="stage-start" type="month" className="field-input" value={stagesStart} onChange={(e) => MONTH_KEY_RE.test(e.target.value) && setStagesStart(e.target.value)} />
                    </div>
                  )}
                  {sel < stages.length - 1 ? (
                    <div>
                      <label className="field-label" htmlFor="stage-months">Lasts (months)</label>
                      <input
                        id="stage-months"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={600}
                        className="field-input mono"
                        value={stage.months || ""}
                        onChange={(e) => updateStage({ months: Math.min(600, Math.max(1, Math.round(Number(e.target.value) || 1))) })}
                      />
                    </div>
                  ) : (
                    <div style={{ alignSelf: "end", fontSize: 13, color: "#9AA6BA", paddingBottom: 10 }}>
                      {stages.length > 1 ? "Last stage — runs until you add another." : "Runs until you add another stage."}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
                  <span style={{ fontSize: 13, color: "#B9C4D6", flex: "1 1 200px" }}>
                    {(() => {
                      const r = stageRange(holdings, sel);
                      return `${stage.name || `Stage ${sel + 1}`}: ${monthLabel(r.start)}${r.end ? ` to ${monthLabel(r.end)}` : " onward"}. Set its percentages below.`;
                    })()}
                  </span>
                  <button type="button" className="text-btn" onClick={() => setAllocPct({})}>Clear %</button>
                  {stages.length > 1 && (
                    <button type="button" className="text-btn danger" onClick={deleteStage}>Delete stage</button>
                  )}
                </div>
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, tableLayout: "fixed" }}>
                <colgroup>
                  <col />
                  <col style={{ width: "25%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "19%" }} />
                </colgroup>
                <thead>
                  <tr style={{ borderBottom: "1px solid rgba(51,214,255,0.2)" }}>
                    <th style={quickTh("left")}>Account</th>
                    <th style={quickTh("right")}>Balance</th>
                    <th style={quickTh("right")} title="Share of your monthly leftover">% of leftover</th>
                    <th style={quickTh("right")}>Per month</th>
                  </tr>
                </thead>
                <tbody>
                  {LEFTOVER_OPTIONS.map((opt) => {
                    const balance = balances[opt.name] ?? 0;
                    const share = pctOf(opt);
                    const monthly = stageMo(opt);
                    const open = expandedAccount === opt.name;
                    return (
                      <tr key={opt.name} style={{ borderBottom: "1px solid rgba(51,214,255,0.08)", background: open ? "rgba(51,214,255,0.08)" : "transparent" }}>
                        <td style={{ padding: "4px 4px 4px 0" }}>
                          <button
                            type="button"
                            onClick={() => setExpandedAccount(open ? null : opt.name)}
                            aria-expanded={open}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 6,
                              width: "100%",
                              minHeight: 44,
                              padding: 0,
                              background: "none",
                              border: "none",
                              color: opt.color,
                              fontWeight: 500,
                              fontSize: 13.5,
                              textAlign: "left",
                              cursor: "pointer",
                            }}
                          >
                            <span aria-hidden="true" style={{ flexShrink: 0, color: "#9AA6BA" }}>{open ? "▾" : "▸"}</span>
                            <span>{opt.name}</span>
                          </button>
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number" inputMode="decimal" min={0} max={ALLOC_MAX} step={100} value={balance}
                            onChange={(e) => setBalance(opt.name, e.target.value)}
                            className="mono quick-input"
                            aria-label={`${opt.name} balance`}
                          />
                        </td>
                        <td style={{ padding: "4px" }}>
                          <div className="pct-wrap">
                            <input
                              type="number" inputMode="decimal" min={0} max={100} step={1}
                              value={share || ""}
                              placeholder="0"
                              onChange={(e) => setPct(opt.name, e.target.value)}
                              className="mono quick-input"
                              aria-label={`${opt.name} percent of leftover`}
                            />
                            <span aria-hidden="true">%</span>
                          </div>
                        </td>
                        <td className="mono" style={{ padding: "4px 0 4px 4px", textAlign: "right", fontSize: 13.5, color: monthly > 0 ? "#E7ECF2" : "#8E9AAD" }}>
                          {fmt(monthly)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: "1px solid rgba(51,214,255,0.25)" }}>
                    <td style={{ padding: "10px 4px 4px 0", fontSize: 13.5, fontWeight: 600 }}>Total</td>
                    <td />
                    <td className="mono" style={{ padding: "10px 4px 4px", textAlign: "right", fontWeight: 700, color: totalPct > 100.05 ? RED : totalPct >= 99.95 ? GREEN : "#E7ECF2" }}>
                      {Math.round(totalPct * 10) / 10}%
                    </td>
                    <td className="mono" style={{ padding: "10px 0 4px 4px", textAlign: "right", fontWeight: 700 }}>{fmt(stageMonthly)}</td>
                  </tr>
                </tfoot>
              </table>
              <div role="status" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.5, color: totalPct > 100.05 ? RED : "#9AA6BA" }}>
                {totalPct > 100.05
                  ? `That's ${Math.round((totalPct - 100) * 10) / 10}% more than your leftover — lower some percentages so the total is 100% or less.`
                  : totalPct >= 99.95
                  ? "✓ All of your leftover has a home."
                  : `${Math.round((100 - totalPct) * 10) / 10}% (${fmt(Math.max(0, leftoverAmount) - stageMonthly)}/mo) isn't assigned yet — it stays in your chequing account.`}
              </div>
              {totalPct < 99.95 && leftoverAmount > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <label htmlFor="assign-rest" style={{ fontSize: 13, color: "#9AA6BA" }}>Put the rest into</label>
                  <select
                    id="assign-rest"
                    className="field-input"
                    style={{ width: "auto", minHeight: 40 }}
                    value=""
                    onChange={(e) => e.target.value && assignRest(e.target.value)}
                  >
                    <option value="">Choose an account…</option>
                    {LEFTOVER_OPTIONS.map((o) => (
                      <option key={o.name} value={o.name}>{o.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Expanded account details modal */}
        {expandedAccount && (
          <div style={{ flex: "1 1 100%", minWidth: 0 }}>
            {LEFTOVER_OPTIONS.map((opt) => {
              if (opt.name !== expandedAccount) return null;

              const balance = balances[opt.name] ?? 0;
              const share = pctOf(opt);

              let roomInfo = null;
              if (opt.room) {
                const used = roomUsed[opt.name] ?? 0;
                const limit =
                  opt.room.type === "income"
                    ? Math.min(grossSalary * opt.room.pct, opt.room.cap)
                    : opt.room.lifetime;
                const remaining = limit - used;
                roomInfo = { used, limit, remaining, annual: opt.room.annual };
              }

              return (
                <div key={opt.name} style={cardStyle}>
                  <CornerBrackets size={10} color={opt.color} />
                  <div className="mono" style={{ fontSize: 12, letterSpacing: "0.1em", color: opt.color, marginBottom: 8 }}>
                    {opt.tag} · {opt.assetClass}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6, color: "#E7ECF2" }}>{opt.name}</div>
                  <p style={{ margin: "0 0 14px", fontSize: 12, lineHeight: 1.5, color: "#9AA6BA" }}>{opt.body}</p>

                  <Field label="Current balance" color={opt.color}>
                    <input type="number" min={0} max={ALLOC_MAX} step={100} value={balance} onChange={(e) => setBalance(opt.name, e.target.value)} className="mono alloc-input" />
                  </Field>
                  <input
                    type="range" min={0} max={ALLOC_MAX} step={500} value={balance}
                    onChange={(e) => setBalance(opt.name, e.target.value)}
                    className="cat-slider"
                    style={{ ...sliderStyle(balance / ALLOC_MAX, opt.color), marginBottom: 12 }}
                  />

                  <label className="field-label" htmlFor={`pct-${opt.name}`}>Share of your leftover</label>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div className="pct-wrap" style={{ width: 110 }}>
                      <input
                        id={`pct-${opt.name}`}
                        type="number" inputMode="decimal" min={0} max={100} step={1}
                        value={share || ""}
                        placeholder="0"
                        onChange={(e) => setPct(opt.name, e.target.value)}
                        className="mono quick-input"
                      />
                      <span aria-hidden="true">%</span>
                    </div>
                    <span style={{ fontSize: 13.5, color: "#B9C4D6" }}>
                      = <span className="mono" style={{ color: "#E7ECF2", fontWeight: 600 }}>{fmt(stageMo(opt))}/mo</span>
                      {stages.length > 1 && <span style={{ color: "#8E9AAD" }}> in {stage.name}</span>}
                    </span>
                  </div>
                  <input
                    type="range" min={0} max={100} step={1} value={share}
                    onChange={(e) => setPct(opt.name, e.target.value)}
                    className="cat-slider"
                    style={{ ...sliderStyle(share / 100, opt.color), margin: "10px 0 14px", width: "100%" }}
                    aria-label={`${opt.name} percent of leftover slider`}
                  />

                  {/* Contribution room */}
                  {roomInfo && (
                    <div style={{ borderTop: "1px solid rgba(51,214,255,0.12)", paddingTop: 10, marginBottom: 10 }}>
                      <div className="mono" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#8E9AAD", marginBottom: 6 }}>
                        <span>ROOM USED</span>
                        <input
                          type="number" min={0} step={500} value={roomInfo.used}
                          onChange={(e) => setRoom(opt.name, e.target.value)}
                          className="mono alloc-input"
                          style={{ width: 82, flex: "0 0 auto", padding: "4px 6px", fontSize: 12 }}
                        />
                      </div>
                      <div style={{ height: 5, background: "rgba(51,214,255,0.1)", borderRadius: 1, overflow: "hidden", marginBottom: 5 }}>
                        <div style={{ height: "100%", width: `${Math.min(100, (roomInfo.used / roomInfo.limit) * 100)}%`, background: roomInfo.remaining < 0 ? RED : opt.color }} />
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: roomInfo.remaining < 0 ? RED : "#7E8CA3" }}>
                        {roomInfo.remaining < 0
                          ? `⚠ over by ${fmt(Math.abs(roomInfo.remaining))} — penalties may apply`
                          : `${fmt(roomInfo.remaining)} room left of ${fmt(roomInfo.limit)}`}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: "#7A879B", marginTop: 3 }}>
                        {opt.room.type === "income" ? "18% of income, CRA capped" : `${fmt(roomInfo.annual)}/yr`}
                      </div>
                    </div>
                  )}

                  {/* Projections */}
                  <div style={{ borderTop: "1px solid rgba(51,214,255,0.12)", paddingTop: 10 }}>
                    <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 7 }}>
                      Projected @ {(effRate(opt) * 100).toFixed(1)}%/yr
                    </div>
                    {HORIZONS.map((yr) => {
                      const pt = projOf(opt)[yr * 12];
                      const fv = adjust(pt.value, yr);
                      const invested = pt.paid;
                      const gain = fv - invested;
                      return (
                        <div key={yr} className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "2.5px 0" }}>
                          <span style={{ color: "#8E9AAD" }}>{yr}y</span>
                          <span>
                            <span style={{ color: "#E7ECF2", fontWeight: 600 }}>{fmt(fv)}</span>
                            {gain > 0 && <span style={{ color: opt.color, marginLeft: 6 }}>+{fmt(gain)}</span>}
                          </span>
                        </div>
                      );
                    })}
                    <div style={{ fontSize: 12, color: "#7A879B", marginTop: 7, lineHeight: 1.4 }}>{opt.rateNote}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ---- Controls ---- */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 18 }}>
        <div style={{ display: "flex", border: "1px solid rgba(51,214,255,0.2)", borderRadius: 2, overflow: "hidden" }}>
          {Object.entries(SCENARIOS).map(([k, s]) => (
            <button
              key={k}
              type="button"
              onClick={() => setScenario(k)}
              className="mono"
              style={{
                fontSize: 12,
                letterSpacing: "0.08em",
                padding: "7px 12px",
                background: scenario === k ? `${s.color}22` : "transparent",
                color: scenario === k ? s.color : "#8E9AAD",
                border: "none",
                cursor: "pointer",
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
        <Toggle on={realDollars} onClick={() => setRealDollars((v) => !v)} label={`INFLATION-ADJ (${(INFLATION * 100).toFixed(1)}%)`} />
        <span className="mono" style={{ fontSize: 12, color: "#7A879B" }}>
          {realDollars ? "showing today's purchasing power" : "showing nominal dollars"}
        </span>
      </div>

      {/* ---- Settings: Goals & Income Sources ---- */}
      {showSettings && (
        <div style={{ background: "rgba(51,214,255,0.08)", border: "1px solid rgba(51,214,255,0.2)", borderRadius: 3, padding: "16px", marginBottom: 18, overflowX: "auto" }}>
          <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: ACCENT, textTransform: "uppercase", marginBottom: 14 }}>
            ⚙ Goals
          </div>

          <div style={{ marginBottom: 18 }}>
            <div className="mono" style={{ fontSize: 12, letterSpacing: "0.1em", color: "#9AA6BA", textTransform: "uppercase", marginBottom: 10 }}>
              ▸ Financial Goals ({goals.length})
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 10, marginBottom: 10 }}>
              {goals.map((g, idx) => (
                <div key={idx} style={{ background: "rgba(51,214,255,0.05)", border: "1px solid rgba(51,214,255,0.15)", borderRadius: 2, padding: 10 }}>
                  <input type="text" value={g.name} onChange={(e) => updateGoal(idx, "name", e.target.value)} placeholder="Goal name" className="mono" style={{ display: "block", width: "100%", marginBottom: 8, padding: "6px", fontSize: 12, background: "rgba(51,214,255,0.05)", border: "1px solid rgba(51,214,255,0.15)", borderRadius: 2, color: "#E7ECF2" }} />
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <div style={{ flex: 1 }}>
                      <label className="mono" style={{ fontSize: 12, color: "#8E9AAD" }}>Target</label>
                      <input type="number" value={g.target} onChange={(e) => updateGoal(idx, "target", Number(e.target.value) || 0)} min="0" step="10000" className="mono" style={{ display: "block", width: "100%", padding: "4px", fontSize: 12, background: "rgba(51,214,255,0.05)", border: "1px solid rgba(51,214,255,0.15)", borderRadius: 2, color: "#E7ECF2" }} />
                    </div>
                    {goals.length > 1 && (
                      <button type="button" onClick={() => deleteGoal(idx)} className="mono" style={{ alignSelf: "flex-end", padding: "4px 8px", fontSize: 12, background: "#FF5470", border: "none", borderRadius: 2, color: "#05070A", cursor: "pointer", fontWeight: 600 }}>
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <button type="button" onClick={addGoal} className="mono" style={{ ...ghostBtn, fontSize: 12, padding: "6px 12px" }}>
              + Add Goal
            </button>
          </div>
        </div>
      )}

      {/* ---- Summary strip ---- */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "clamp(8px, 2vw, 12px)", marginBottom: 18 }}>
        <Stat label="Total holdings" value={fmt(totalBalance)} />
        <Stat label="Your income" value={fmt(householdGross)} sub="per year · set on Budget tab" />
        <Stat label="Monthly in" value={fmt(totalMonthly)} sub={`${fmt(Math.abs(contribRemaining))} ${contribRemaining >= 0 ? "not yet assigned" : "more than you have left"}`} subColor={contribRemaining >= 0 ? GREEN : RED} />
        <Stat label="Blended rate" value={`${(blendedRate * 100).toFixed(2)}%`} sub={`${scen.label.toLowerCase()}`} subColor={scen.color} />
        <Stat
          label="Emergency runway"
          value={`${runwayMonths.toFixed(1)}mo`}
          sub={runwayMonths >= 3 ? "✓ target met" : "⚠ low"}
          subColor={runwayMonths >= 3 ? GREEN : RED}
        />
        <Stat label="Growth / safe" value={`${growthPct.toFixed(0)} / ${(100 - growthPct).toFixed(0)}`} sub="% investments vs cash & bonds" />
      </div>

      {/* ---- Stacked projection chart ---- */}
      <Panel title={`▸ ${PROJECTION_YEARS}-year projection by account`}>
        {totalBalance + totalMonthly > 0 ? (
          <StackedAreaChart series={stackSeries} max={stackMax} years={PROJECTION_YEARS} />
        ) : (
          <Empty>Enter balances or monthly contributions in "Your accounts" above to see projected growth.</Empty>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 12 }}>
          {stackSeries.map((s) => (
            <div key={s.name} className="mono" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#7E8CA3" }}>
              <span style={{ width: 8, height: 8, background: s.color, boxShadow: `0 0 5px ${s.color}` }} />
              {s.name}
            </div>
          ))}
        </div>
      </Panel>

      {/* ---- Goal + stress test ---- */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14, marginBottom: 18 }}>
        <Panel title="▸ Goal progress" noMargin>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span className="mono" style={{ fontSize: 12, color: ACCENT }}>$</span>
            <input
              type="number"
              min={0}
              step={5000}
              value={goal}
              onChange={(e) => setGoal(num(e.target.value, 100000000))}
              className="mono alloc-input"
              aria-label="Goal amount"
            />
          </div>
          <div style={{ height: 10, background: "rgba(51,214,255,0.1)", borderRadius: 1, overflow: "hidden", marginBottom: 8 }}>
            <div style={{ height: "100%", width: `${goalPct}%`, background: `linear-gradient(90deg, ${ACCENT}, ${GREEN})`, boxShadow: `0 0 12px ${ACCENT}`, transition: "width 0.4s ease" }} />
          </div>
          <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#7E8CA3" }}>
            <span>{goalPct.toFixed(1)}% there</span>
            <span style={{ color: "#E7ECF2" }}>
              {yearsToGoal === 0
                ? "goal reached"
                : yearsToGoal === null
                ? "not reachable at this rate"
                : `${yearsToGoal.toFixed(1)} yrs to go`}
            </span>
          </div>
        </Panel>

        <Panel title="▸ Job-loss stress test" noMargin>
          <p style={{ margin: "0 0 10px", fontSize: 12, lineHeight: 1.5, color: "#9AA6BA" }}>
            If income stopped, liquid savings alone would cover{" "}
            <strong style={{ color: runwayMonths >= 3 ? GREEN : RED }}>{runwayMonths.toFixed(1)} months</strong> of
            your spending at {fmt(monthlyExpenses)}/mo.
          </p>
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#9AA6BA" }}>
            After 3 more years of contributions, that rises to{" "}
            <strong style={{ color: "#E7ECF2" }}>{jobLossMonths.toFixed(1)} months</strong>.
          </p>
        </Panel>
      </div>

      {/* ---- Asset class breakdown ---- */}
      <Panel title="▸ Asset class exposure (across all accounts)">
        {classRows.length === 0 ? (
          <Empty>Add balances to see how your exposure splits by asset class.</Empty>
        ) : (
          <>
            <div style={{ display: "flex", height: 26, borderRadius: 1, overflow: "hidden", marginBottom: 14 }}>
              {classRows.map(([cls, v]) => (
                <div
                  key={cls}
                  title={`${cls}: ${fmt(v)}`}
                  style={{
                    width: `${(v / totalBalance) * 100}%`,
                    background: ASSET_CLASS_COLORS[cls],
                    boxShadow: `0 0 12px ${ASSET_CLASS_COLORS[cls]}66`,
                  }}
                />
              ))}
            </div>
            {classRows.map(([cls, v]) => (
              <div key={cls} className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "4px 0" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, color: "#B9C4D6" }}>
                  <span style={{ width: 8, height: 8, background: ASSET_CLASS_COLORS[cls] }} />
                  {cls}
                </span>
                <span>
                  <span style={{ color: "#8E9AAD", marginRight: 10 }}>{((v / totalBalance) * 100).toFixed(1)}%</span>
                  <span style={{ color: "#E7ECF2", fontWeight: 600 }}>{fmt(v)}</span>
                </span>
              </div>
            ))}
          </>
        )}
      </Panel>

      {/* ---- Grand totals ---- */}
      <div style={{ position: "relative", marginTop: 24, background: "rgba(51,214,255,0.05)", border: "1px solid rgba(51,214,255,0.28)", borderRadius: 3, padding: "20px 20px 22px" }}>
        <CornerBrackets size={14} />
        <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: ACCENT, textTransform: "uppercase", marginBottom: 16 }}>
          ▸ Combined portfolio · {scen.label} case{realDollars ? " · today's dollars" : ""}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 16 }}>
          <div>
            <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 6 }}>
              Today
            </div>
            <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: "#E7ECF2" }}>{fmt(totalBalance)}</div>
            <div className="mono" style={{ fontSize: 12, color: "#7A879B", marginTop: 4 }}>
              +{fmt(totalMonthly)}/mo
            </div>
          </div>
          {HORIZONS.map((yr) => {
            const total = totalAt(yr);
            const invested = paidAtMonth(yr * 12);
            const gain = total - invested;
            return (
              <div key={yr}>
                <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 6 }}>
                  After {yr} year{yr > 1 ? "s" : ""}
                </div>
                <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: ACCENT, textShadow: "0 0 18px rgba(51,214,255,0.4)" }}>
                  {fmt(total)}
                </div>
                <div className="mono" style={{ fontSize: 12, color: gain > 0 ? GREEN : "#7A879B", marginTop: 4 }}>
                  {gain > 0 ? `+${fmt(gain)} growth` : "—"}
                </div>
              </div>
            );
          })}
        </div>
        <p style={{ margin: "18px 0 0", fontSize: 12, lineHeight: 1.5, color: "#8391A6" }}>
          Compounded monthly on current balances plus recurring contributions, before fees and (outside registered
          accounts) tax. Rates are illustrative assumptions, not predictions — actual returns vary widely and market
          assets can lose value. General information only, not personalized financial advice.
        </p>
      </div>

      {/* ---- Snapshot history ---- */}
      {showSnapshots && snapshots.length > 0 && (
        <div style={{ position: "relative", marginTop: 24, background: "rgba(51,214,255,0.05)", border: "1px solid rgba(51,214,255,0.28)", borderRadius: 3, padding: "clamp(12px, 3vw, 20px)" }}>
          <CornerBrackets size={14} />
          <div className="mono" style={{ fontSize: 13, letterSpacing: "0.08em", color: ACCENT, textTransform: "uppercase", marginBottom: 12 }}>
            ▸ Performance History · {snapshots.length} snapshot{snapshots.length !== 1 ? "s" : ""}
          </div>
          <div style={{ overflowX: "auto", margin: "0 -clamp(8px, 2vw, 12px)" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 320 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(51,214,255,0.2)" }}>
                  <th style={{ textAlign: "left", padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", color: "#8E9AAD", fontWeight: 600 }}>Date</th>
                  <th style={{ textAlign: "right", padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", color: "#8E9AAD", fontWeight: 600 }}>Balance</th>
                  <th style={{ textAlign: "right", padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", color: "#8E9AAD", fontWeight: 600 }}>Δ</th>
                  <th style={{ textAlign: "right", padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", color: "#8E9AAD", fontWeight: 600 }}>%</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((snap, idx) => {
                  const daysAgo = Math.floor((Date.now() - new Date(snap.date).getTime()) / (1000 * 60 * 60 * 24));
                  const diff = totalBalance - snap.totalBalance;
                  const pct = snap.totalBalance > 0 ? ((diff / snap.totalBalance) * 100).toFixed(1) : 0;
                  return (
                    <tr key={idx} style={{ borderBottom: "1px solid rgba(51,214,255,0.08)" }}>
                      <td style={{ padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", color: "#9AA6BA", whiteSpace: "nowrap" }}>
                        {new Date(snap.date).toLocaleDateString("en-US", {month:"short", day:"2-digit"})} ({daysAgo}d)
                      </td>
                      <td style={{ padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", textAlign: "right", color: "#E7ECF2" }}>{fmt(snap.totalBalance)}</td>
                      <td style={{ padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", textAlign: "right", color: diff > 0 ? GREEN : "#FF5470", whiteSpace: "nowrap" }}>
                        {diff > 0 ? "+" : ""}{fmt(Math.abs(diff))}
                      </td>
                      <td style={{ padding: "clamp(6px, 1.5vw, 8px) clamp(6px, 1vw, 12px)", textAlign: "right", color: pct > 0 ? GREEN : "#FF5470" }}>
                        {pct > 0 ? "+" : ""}{pct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 13, color: "#7A879B", marginTop: 8 }}>
            Track performance over time to validate your projections.
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Small presentational helpers ----

const ghostBtn = {
  flexShrink: 0,
  fontSize: 12,
  letterSpacing: "0.08em",
  color: ACCENT,
  background: "rgba(51,214,255,0.08)",
  border: "1px solid rgba(51,214,255,0.3)",
  borderRadius: 2,
  padding: "8px 12px",
  cursor: "pointer",
};

const cardStyle = {
  position: "relative",
  background: "rgba(51,214,255,0.03)",
  border: "1px solid rgba(51,214,255,0.16)",
  borderRadius: 3,
  padding: "16px 16px 18px",
  display: "flex",
  flexDirection: "column",
};

const quickTh = (align) => ({ textAlign: align, padding: "6px 4px", color: "#8E9AAD", fontWeight: 600, fontSize: 12.5 });

const sliderStyle = (frac, color) => ({
  background: `linear-gradient(to right, ${color} 0%, ${color} ${frac * 100}%, rgba(51,214,255,0.14) ${frac * 100}%, rgba(51,214,255,0.14) 100%)`,
  "--thumb-color": color,
});

function Field({ label, color, children }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 5 }}>
        {label}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="mono" style={{ fontSize: 13, color }}>$</span>
        {children}
      </div>
    </div>
  );
}

function Stat({ label, value, sub, subColor }) {
  return (
    <div style={{ position: "relative", background: "rgba(51,214,255,0.035)", border: "1px solid rgba(51,214,255,0.16)", borderRadius: 3, padding: "12px 14px" }}>
      <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 5 }}>
        {label}
      </div>
      <div className="mono" style={{ fontSize: 17, fontWeight: 700, color: "#E7ECF2" }}>{value}</div>
      {sub && (
        <div className="mono" style={{ fontSize: 12, color: subColor ?? "#7A879B", marginTop: 3 }}>{sub}</div>
      )}
    </div>
  );
}

function Panel({ title, children, noMargin }) {
  return (
    <div style={{ position: "relative", background: "rgba(51,214,255,0.025)", border: "1px solid rgba(51,214,255,0.16)", borderRadius: 3, padding: "16px 18px 18px", marginBottom: noMargin ? 0 : 18 }}>
      <CornerBrackets size={10} />
      <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 14 }}>
        {title}
      </div>
      {children}
    </div>
  );
}

function Empty({ children }) {
  return (
    <div className="mono" style={{ fontSize: 12.5, color: "#7A879B", padding: "20px 0", textAlign: "center" }}>
      {children}
    </div>
  );
}

function Toggle({ on, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mono"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        letterSpacing: "0.06em",
        color: on ? ACCENT : "#8E9AAD",
        background: on ? "rgba(51,214,255,0.1)" : "transparent",
        border: `1px solid ${on ? "rgba(51,214,255,0.35)" : "rgba(51,214,255,0.15)"}`,
        borderRadius: 2,
        padding: "7px 12px",
        cursor: "pointer",
      }}
    >
      <span style={{ width: 7, height: 7, background: on ? ACCENT : "#7A879B", boxShadow: on ? `0 0 6px ${ACCENT}` : "none" }} />
      {label}
    </button>
  );
}

function StackedAreaChart({ series, max, years }) {
  const W = 700;
  const H = 240;
  const PADL = 54;
  const PADB = 24;
  const PADT = 8;
  const plotW = W - PADL - 8;
  const plotH = H - PADB - PADT;

  const xAt = (y) => PADL + (y / years) * plotW;
  const yAt = (v) => PADT + plotH - (v / max) * plotH;

  // Build cumulative bands
  const cum = Array.from({ length: years + 1 }, () => 0);
  const bands = series.map((s) => {
    const lower = [...cum];
    s.points.forEach((p, i) => (cum[i] += p));
    const upper = [...cum];
    return { ...s, lower, upper };
  });

  const gridVals = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {gridVals.map((v, i) => (
        <g key={i}>
          <line x1={PADL} y1={yAt(v)} x2={W - 8} y2={yAt(v)} stroke="rgba(51,214,255,0.12)" strokeWidth={1} />
          <text x={PADL - 8} y={yAt(v) + 3.5} textAnchor="end" fontSize={12} fill="#7A879B" fontFamily="'JetBrains Mono', monospace">
            {v >= 1000 ? `${Math.round(v / 1000)}k` : Math.round(v)}
          </text>
        </g>
      ))}

      {bands.map((b) => {
        const up = b.upper.map((v, i) => `${xAt(i)},${yAt(v)}`).join(" ");
        const down = [...b.lower].reverse().map((v, i) => `${xAt(years - i)},${yAt(v)}`).join(" ");
        return (
          <polygon
            key={b.name}
            points={`${up} ${down}`}
            fill={b.color}
            fillOpacity={0.55}
            stroke={b.color}
            strokeWidth={1.25}
          />
        );
      })}

      {Array.from({ length: years + 1 }, (_, y) => y).filter((y) => y % 2 === 0).map((y) => (
        <text key={y} x={xAt(y)} y={H - 7} textAnchor="middle" fontSize={12} fill="#7A879B" fontFamily="'JetBrains Mono', monospace">
          {y}y
        </text>
      ))}
    </svg>
  );
}


function InfoSection({ title, children, last }) {
  return (
    <div style={{ marginBottom: last ? 0 : 16, paddingBottom: last ? 0 : 16, borderBottom: last ? "none" : "1px solid rgba(51,214,255,0.1)" }}>
      <div className="mono" style={{ fontSize: 12, letterSpacing: "0.1em", color: "#8E9AAD", textTransform: "uppercase", marginBottom: 6 }}>
        {title}
      </div>
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "#B9C4D6" }}>{children}</p>
    </div>
  );
}

function CompareRow({ label, then, now, invert = false }) {
  const delta = now - then;
  const good = invert ? delta < 0 : delta > 0;
  const isFlat = Math.abs(delta) < 0.5;
  const deltaColor = isFlat ? "#8E9AAD" : good ? "#4FC98A" : "#EC5F5F";
  const arrow = isFlat ? "—" : delta > 0 ? "▲" : "▼";
  return (
    <>
      <span style={{ color: "#B9C4D6" }}>{label}</span>
      <span className="mono" style={{ color: "#8E9AAD", textAlign: "right" }}>{fmt(then)}</span>
      <span className="mono" style={{ color: "#E7ECF2", fontWeight: 600, textAlign: "right" }}>{fmt(now)}</span>
      <span className="mono" style={{ color: deltaColor, textAlign: "right" }}>
        {arrow} {fmt(Math.abs(delta))}
      </span>
    </>
  );
}

// ---- Spending: quick add, month progress, transaction list, import ----

const PREF_KEY = "budget-telemetry:entry-prefs"; // last category / payer used, per device

function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY)) || {};
  } catch {
    return {};
  }
}
function writePrefs(p) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    /* not critical */
  }
}

const categoryName = (id, categories) => categories.find((c) => c.id === id)?.name || "Uncategorised";

function CategorySelect({ value, categories, onChange, id, label, includeNone = true, className = "field-input" }) {
  return (
    <select id={id} aria-label={label} className={className} value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
      {includeNone && <option value="">Uncategorised</option>}
      {GROUPS.map((g) => {
        const inGroup = categories.filter((c) => c.group === g);
        if (!inGroup.length) return null;
        return (
          <optgroup key={g} label={g}>
            {inGroup.map((c) => (
              <option key={c.id} value={c.id}>{c.name || "Unnamed"}</option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

// Fast entry: amount first, remembers the last category. Shared bills are entered in
// full; the hint shows your share.
function QuickAddForm({ categories, share, onAdd, compact = false }) {
  const prefs = readPrefs();
  const validCat = (id) => (categories.some((c) => c.id === id) ? id : null);
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState(validCat(prefs.categoryId));
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState(null);
  const cat = categories.find((c) => c.id === categoryId);
  const frac = cat ? splitFraction(cat.split, share) : 1;
  const typed = parseAmount(amount);
  const amountRef = useRef(null);

  const submit = (e) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (!value || value <= 0) {
      setNote({ ok: false, text: "Enter an amount first." });
      amountRef.current?.focus();
      return;
    }
    onAdd({ id: newId("t"), date, amount: Math.round(value * 100) / 100, description: description.trim(), categoryId: validCat(categoryId), paidBy: null });
    writePrefs({ categoryId });
    setNote({
      ok: true,
      text: `Added ${fmtCents(value)} to ${categoryName(categoryId, categories)}${frac < 1 ? ` — your share ${fmtCents(value * frac)}` : ""}.`,
    });
    setAmount("");
    setDescription("");
    amountRef.current?.focus();
  };

  return (
    <form className="panel fade-up" onSubmit={submit} style={{ marginBottom: 18 }}>
      <CornerBrackets />
      <div className="panel-title">Add a purchase</div>
      <div className="qa-grid">
        <div className="qa-amount">
          <label className="field-label" htmlFor="qa-amount">Amount</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="mono" style={{ color: ACCENT, fontSize: 18 }}>$</span>
            <input
              id="qa-amount"
              ref={amountRef}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setNote(null);
              }}
              className="field-input mono"
              style={{ fontSize: 18, fontWeight: 600 }}
            />
          </div>
        </div>
        <div>
          <label className="field-label" htmlFor="qa-cat">Category</label>
          <CategorySelect id="qa-cat" value={categoryId} categories={categories} onChange={setCategoryId} />
          {frac < 1 && (
            <div style={{ fontSize: 12.5, color: "#8E9AAD", marginTop: 4 }}>
              Enter the whole bill — your share is {pct(frac)}
              {typed > 0 ? ` (${fmtCents(typed * frac)})` : ""}.
            </div>
          )}
        </div>
        <div className="qa-desc">
          <label className="field-label" htmlFor="qa-desc">What was it? (optional)</label>
          <input id="qa-desc" type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Costco" className="field-input" />
        </div>
        {!compact && (
          <div>
            <label className="field-label" htmlFor="qa-date">Date</label>
            <input id="qa-date" type="date" value={date} onChange={(e) => setDate(e.target.value || todayISO())} className="field-input" />
          </div>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, flexWrap: "wrap" }}>
        <button type="submit" className="text-btn primary">+ Add</button>
        {note && (
          <span role="status" style={{ fontSize: 13.5, color: note.ok ? GREEN : RED }}>
            {note.ok ? "✓ " : ""}
            {note.text}
          </span>
        )}
      </div>
    </form>
  );
}

const fmtCents = (n) => {
  const s = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}$${s}`;
};

const PACE_COLORS = { ok: GREEN, ahead: "#FFC145", over: RED };

function ProgressBar({ spent, planned, elapsed, status, label }) {
  const pct = planned > 0 ? Math.min(100, (spent / planned) * 100) : spent > 0 ? 100 : 0;
  const color = PACE_COLORS[status] || GREEN;
  return (
    <div className="bar" role="img" aria-label={label}>
      <div className="bar-fill" style={{ width: `${Math.max(0, pct)}%`, background: color, boxShadow: `0 0 8px ${color}88` }} />
      {elapsed > 0 && elapsed < 1 && <div className="pace-mark" style={{ left: `${elapsed * 100}%` }} title="How far through the period we are" />}
    </div>
  );
}

function MonthProgress({ stats, monthKey, onPick, activeId }) {
  const { rows, elapsed } = stats;
  const monthlyRows = rows.filter((r) => !r.yearly && (r.planned > 0 || r.spent !== 0));
  const yearlyRows = rows.filter((r) => r.yearly && (r.planned > 0 || r.spent !== 0));
  const yearFrac = (Number(monthKey.slice(5)) - 1 + elapsed) / 12;

  const renderRow = (r, frac) => {
    const status = paceStatus(r, elapsed, monthKey);
    const left = r.planned - r.spent;
    const active = activeId === r.category.id;
    return (
      <button key={r.category.id} type="button" className={`progress-row${active ? " is-active" : ""}`} onClick={() => onPick(active ? null : r.category.id)} aria-pressed={active}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
          <span style={{ fontSize: 14, color: "#E7ECF2", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {r.category.name || "Unnamed"}
          </span>
          <span className="mono" style={{ fontSize: 13, color: "#B9C4D6", flexShrink: 0 }}>
            {fmt(r.spent)} <span style={{ color: "#8E9AAD" }}>of {fmt(r.planned)}</span>
          </span>
        </div>
        <ProgressBar spent={r.spent} planned={r.planned} elapsed={frac} status={status} label={`${r.category.name}: ${fmt(r.spent)} of ${fmt(r.planned)}`} />
        <div style={{ fontSize: 12.5, color: PACE_COLORS[status] === GREEN ? "#8E9AAD" : PACE_COLORS[status], textAlign: "left" }}>
          {status === "over" ? `${fmt(-left)} over` : `${fmt(left)} left`}
          {status === "ahead" && " · spending faster than planned"}
        </div>
      </button>
    );
  };

  return (
    <div className="panel fade-up" style={{ marginBottom: 18 }}>
      <CornerBrackets />
      <div className="panel-title" style={{ marginBottom: 4 }}>Plan vs actual</div>
      <div style={{ fontSize: 12.5, color: "#8E9AAD", marginBottom: 8 }}>
        The thin line marks how far through the month we are. Tap a category to see its purchases.
      </div>
      {monthlyRows.length === 0 && yearlyRows.length === 0 && (
        <div style={{ fontSize: 13.5, color: "#9AA6BA", padding: "8px 0" }}>Add categories on the Budget tab to track against a plan.</div>
      )}
      <div className="progress-grid">
        {monthlyRows.map((r) => (
          renderRow(r, elapsed)
        ))}
      </div>
      {stats.uncategorized !== 0 && (
        <button type="button" className={`progress-row${activeId === UNCATEGORIZED ? " is-active" : ""}`} onClick={() => onPick(activeId === UNCATEGORIZED ? null : UNCATEGORIZED)} style={{ marginTop: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
            <span style={{ color: "#FFC145" }}>Uncategorised</span>
            <span className="mono" style={{ color: "#B9C4D6" }}>{fmt(stats.uncategorized)}</span>
          </div>
          <div style={{ fontSize: 12.5, color: "#8E9AAD", textAlign: "left" }}>Not in your plan yet — tap to sort these into categories.</div>
        </button>
      )}
      {yearlyRows.length > 0 && (
        <>
          <div style={{ fontSize: 13, color: "#9AA6BA", margin: "14px 0 4px" }}>Yearly costs — spent so far this year</div>
          <div className="progress-grid">
            {yearlyRows.map((r) => (
              renderRow(r, yearFrac)
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function TransactionEditor({ tx, categories, update, onDelete, onDone }) {
  return (
    <div className="editor" style={{ marginLeft: 0 }}>
      <div className="editor-grid">
        <div>
          <label className="field-label" htmlFor={`txa-${tx.id}`}>Amount (whole bill)</label>
          <MoneyInput id={`txa-${tx.id}`} value={tx.amount} step={0.01} onChange={(v) => update({ amount: v })} label="Amount" />
        </div>
        <div>
          <label className="field-label" htmlFor={`txd-${tx.id}`}>Date</label>
          <input id={`txd-${tx.id}`} type="date" className="field-input" value={tx.date} onChange={(e) => e.target.value && update({ date: e.target.value })} />
        </div>
        <div>
          <label className="field-label" htmlFor={`txc-${tx.id}`}>Category</label>
          <CategorySelect id={`txc-${tx.id}`} value={tx.categoryId} categories={categories} onChange={(v) => update({ categoryId: v })} />
        </div>
      </div>
      <label className="field-label" htmlFor={`txn-${tx.id}`}>Description</label>
      <input id={`txn-${tx.id}`} type="text" className="field-input" value={tx.description} onChange={(e) => update({ description: e.target.value })} />
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" className="text-btn" onClick={onDone}>Done</button>
        <button type="button" className="text-btn danger" onClick={onDelete} style={{ marginLeft: "auto" }}>Delete</button>
      </div>
    </div>
  );
}

function TransactionList({ transactions, categories, share, monthKey, filterCat, setFilterCat, updateTx, deleteTx }) {
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState(null);
  const ids = new Set(categories.map((c) => c.id));
  const catById = new Map(categories.map((c) => [c.id, c]));

  const q = query.trim().toLowerCase();
  const list = transactions
    .filter((t) => t.date.startsWith(monthKey))
    .filter((t) => {
      if (filterCat === UNCATEGORIZED) return !ids.has(t.categoryId);
      return !filterCat || t.categoryId === filterCat;
    })
    .filter((t) => !q || t.description.toLowerCase().includes(q) || categoryName(t.categoryId, categories).toLowerCase().includes(q))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const total = list.reduce((s, t) => s + t.amount, 0);
  const myTotal = list.reduce((s, t) => s + txShare(t, catById, share), 0);

  return (
    <div className="panel fade-up">
      <CornerBrackets />
      <div className="panel-title">Purchases in {monthLabel(monthKey)}</div>
      <div className="filter-row">
        <input type="search" className="field-input" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search purchases" />
        <select className="field-input" value={filterCat || ""} onChange={(e) => setFilterCat(e.target.value || null)} aria-label="Filter by category">
          <option value="">All categories</option>
          <option value={UNCATEGORIZED}>Uncategorised</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name || "Unnamed"}</option>
          ))}
        </select>
      </div>
      <div style={{ fontSize: 13, color: "#9AA6BA", margin: "10px 0 6px" }}>
        {list.length} purchase{list.length === 1 ? "" : "s"} · <span className="mono" style={{ color: "#E7ECF2" }}>{fmtCents(total)}</span>
        {Math.abs(myTotal - total) > 0.005 && <> · your share <span className="mono" style={{ color: ACCENT }}>{fmtCents(myTotal)}</span></>}
        {(filterCat || q) && (
          <button type="button" className="link-btn" style={{ padding: "0 0 0 10px", minHeight: 0 }} onClick={() => { setFilterCat(null); setQuery(""); }}>
            Clear filters
          </button>
        )}
      </div>
      {list.length === 0 && <div style={{ fontSize: 13.5, color: "#8E9AAD", padding: "12px 0" }}>Nothing here yet.</div>}
      {list.map((t) => {
        const open = openId === t.id;
        const known = ids.has(t.categoryId);
        const cat = catById.get(t.categoryId);
        const frac = cat ? splitFraction(cat.split, share) : 1;
        return (
          <div key={t.id} className={`tx-row${open ? " is-open" : ""}`}>
            <button type="button" className="tx-main" onClick={() => setOpenId(open ? null : t.id)} aria-expanded={open}>
              <span className="tx-date mono">{shortDate(t.date)}</span>
              <span className="tx-text">
                <span className="tx-desc">{t.description || categoryName(t.categoryId, categories)}</span>
                <span className="tx-meta" style={{ color: known ? "#8E9AAD" : "#FFC145" }}>
                  {categoryName(t.categoryId, categories)}
                  {frac < 1 && ` · your share ${fmtCents(t.amount * frac)}`}
                </span>
              </span>
              <span className="tx-amt mono" style={{ color: t.amount < 0 ? GREEN : "#E7ECF2" }}>{fmtCents(t.amount)}</span>
            </button>
            {open && (
              <TransactionEditor
                tx={t}
                categories={categories}
                update={(patch) => updateTx(t.id, patch)}
                onDelete={() => { setOpenId(null); deleteTx(t.id); }}
                onDone={() => setOpenId(null)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function UndoToast({ toast, onUndo, onClose }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, 8000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.undo && <button type="button" className="link-btn" style={{ padding: 0 }} onClick={onUndo}>Undo</button>}
      <button type="button" className="link-btn" style={{ padding: 0, color: "#9AA6BA" }} onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}

// ---- Bank CSV import: pick file -> check columns -> review & categorise ----

function ImportWizard({ categories, transactions, rules, onImport, onClose }) {
  const [step, setStep] = useState("file");
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState([]);
  const [hasHeader, setHasHeader] = useState(false);
  const [map, setMap] = useState(null);
  const [review, setReview] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const body = hasHeader ? rows.slice(1) : rows;
  const header = hasHeader ? rows[0] : null;
  const colCount = Math.max(0, ...rows.map((r) => r.length));
  const colName = (i) => (header && header[i] ? `${header[i]}` : `Column ${i + 1}`) + (body[0]?.[i] ? ` — e.g. "${String(body[0][i]).slice(0, 24)}"` : "");

  const loadFile = async (file) => {
    setError(null);
    try {
      const text = await file.text();
      const parsed = parseCSV(text);
      if (parsed.length === 0) throw new Error("empty");
      const header0 = looksLikeHeader(parsed[0]);
      const guess = guessColumns(parsed, header0);
      const b = header0 ? parsed.slice(1) : parsed;
      setFileName(file.name);
      setRows(parsed);
      setHasHeader(header0);
      setMap({
        ...guess,
        dateFormat: guessDateFormat(b.map((r) => r[guess.date])),
        sign: guess.mode === "single" && guess.amount != null ? guessSign(b, guess.amount) : "positive",
      });
      setStep("map");
    } catch {
      setError("Couldn't read that file. Make sure it's a .csv export from your bank.");
    }
  };

  // A real (hidden) input in the page — detached inputs are unreliable on some mobile browsers.
  const fileRef = useRef(null);
  const pickFile = () => {
    if (fileRef.current) fileRef.current.value = "";
    fileRef.current?.click();
  };

  const preview = map ? readImportRows(body, map) : [];
  const mapReady = map && map.date != null && (map.mode === "single" ? map.amount != null : map.debit != null || map.credit != null);

  const toReview = () => {
    const existing = new Set(transactions.map(dupKey));
    setReview(
      preview.map((r, i) => {
        const dup = existing.has(dupKey(r));
        const moneyIn = r.amount < 0;
        const s = suggestCategory(r.description, rules, categories);
        return { ...r, key: i, include: !dup && !moneyIn, dup, moneyIn, categoryId: s.categoryId, via: s.via, manual: false };
      })
    );
    setStep("review");
  };

  // Choosing a category teaches the app: other rows from the same merchant follow along
  // (unless you've set them yourself), and the rule is saved for next time.
  const setRowCategory = (key, categoryId) =>
    setReview((rs) => {
      const target = rs.find((r) => r.key === key);
      const m = merchantKey(target.description);
      return rs.map((r) => {
        if (r.key === key) return { ...r, categoryId, manual: true, via: "you" };
        if (m && !r.manual && merchantKey(r.description) === m) return { ...r, categoryId, via: "you" };
        return r;
      });
    });

  const chosen = review.filter((r) => r.include);
  const finish = () => {
    const txs = chosen.map((r) => ({ id: newId("t"), date: r.date, amount: r.amount, description: r.description, categoryId: r.categoryId, paidBy: null }));
    const learned = review.filter((r) => r.manual && r.categoryId).map((r) => ({ match: merchantKey(r.description), categoryId: r.categoryId }));
    onImport(txs, learned, {
      skippedDup: review.filter((r) => r.dup && !r.include).length,
      skippedIn: review.filter((r) => r.moneyIn && !r.include).length,
    });
  };

  const setM = (patch) => setMap((m) => ({ ...m, ...patch }));
  const colSelect = (field, label, allowNone = false) => (
    <div>
      <label className="field-label" htmlFor={`map-${field}`}>{label}</label>
      <select id={`map-${field}`} className="field-input" value={map[field] ?? ""} onChange={(e) => setM({ [field]: e.target.value === "" ? null : Number(e.target.value) })}>
        {allowNone && <option value="">(none)</option>}
        {[...Array(colCount).keys()].map((i) => (
          <option key={i} value={i}>{colName(i)}</option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Import bank transactions" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <div className="panel-title" style={{ margin: 0 }}>Import from your bank</div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close import">✕</button>
        </div>
        <ol className="steps">
          {["Choose file", "Check columns", "Review"].map((s, i) => (
            <li key={s} aria-current={["file", "map", "review"][i] === step ? "step" : undefined}>{s}</li>
          ))}
        </ol>

        {step === "file" && (
          <div>
            <p style={{ fontSize: 14, color: "#B9C4D6", lineHeight: 1.55, marginTop: 0 }}>
              Download your account or credit-card activity as a <strong>CSV</strong> file from online banking (most
              Canadian banks offer this under "Download transactions"), then choose it here. Nothing leaves this device.
            </p>
            <button type="button" className="text-btn primary" onClick={pickFile}>Choose CSV file…</button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              style={{ display: "none" }}
              onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])}
            />
            {error && <p role="alert" style={{ color: RED, fontSize: 13.5 }}>{error}</p>}
          </div>
        )}

        {step === "map" && map && (
          <div>
            <p style={{ fontSize: 13.5, color: "#9AA6BA", marginTop: 0 }}>
              {fileName} · {body.length} rows. Check these guesses against the preview below.
            </p>
            <label className="check-row">
              <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} />
              First row is column names
            </label>
            <div className="editor-grid">
              {colSelect("date", "Date column")}
              {colSelect("desc", "Description column", true)}
              <div>
                <label className="field-label" htmlFor="map-mode">Amounts are in</label>
                <select id="map-mode" className="field-input" value={map.mode} onChange={(e) => setM({ mode: e.target.value })}>
                  <option value="single">One column (+/−)</option>
                  <option value="split">Separate money-out / money-in columns</option>
                </select>
              </div>
              {map.mode === "single" ? (
                <>
                  {colSelect("amount", "Amount column")}
                  <div>
                    <label className="field-label" htmlFor="map-sign">Purchases show as</label>
                    <select id="map-sign" className="field-input" value={map.sign} onChange={(e) => setM({ sign: e.target.value })}>
                      <option value="negative">Negative numbers (−45.00)</option>
                      <option value="positive">Positive numbers (45.00)</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  {colSelect("debit", "Money out column", true)}
                  {colSelect("credit", "Money in column", true)}
                </>
              )}
              <div>
                <label className="field-label" htmlFor="map-df">Date style</label>
                <select id="map-df" className="field-input" value={map.dateFormat} onChange={(e) => setM({ dateFormat: e.target.value })}>
                  {Object.entries(DATE_FORMATS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ fontSize: 13, color: "#9AA6BA", margin: "14px 0 6px" }}>Preview ({preview.length} usable rows)</div>
            <div className="preview">
              {preview.slice(0, 6).map((r) => (
                <div key={r.row} className="preview-row">
                  <span className="mono">{r.date}</span>
                  <span className="preview-desc">{r.description || "—"}</span>
                  <span className="mono" style={{ color: r.amount < 0 ? GREEN : "#E7ECF2" }}>
                    {r.amount < 0 ? `+${fmtCents(-r.amount)} in` : fmtCents(r.amount)}
                  </span>
                </div>
              ))}
              {preview.length === 0 && <div style={{ color: RED, fontSize: 13.5, padding: 8 }}>No rows could be read with these settings — try different columns.</div>}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button type="button" className="text-btn" onClick={() => setStep("file")}>Back</button>
              <button type="button" className="text-btn primary" disabled={!mapReady || preview.length === 0} onClick={toReview} style={{ marginLeft: "auto" }}>
                Next: review {preview.length} rows
              </button>
            </div>
          </div>
        )}

        {step === "review" && (
          <div>
            <p style={{ fontSize: 13.5, color: "#9AA6BA", marginTop: 0, lineHeight: 1.5 }}>
              Untick anything you don't want. Pick a category for a row and other purchases from the same place follow —
              the app remembers it for next time. Money coming in and possible duplicates start unticked.
            </p>
            <div className="review-list">
              {review.map((r) => (
                <div key={r.key} className={`review-row${r.include ? "" : " is-off"}`}>
                  <input
                    type="checkbox"
                    checked={r.include}
                    onChange={(e) => setReview((rs) => rs.map((x) => (x.key === r.key ? { ...x, include: e.target.checked } : x)))}
                    aria-label={`Include ${r.description} ${fmtCents(r.amount)}`}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span className="preview-desc" style={{ fontSize: 13.5 }}>{r.description || "—"}</span>
                      <span className="mono" style={{ flexShrink: 0, color: r.moneyIn ? GREEN : "#E7ECF2" }}>
                        {r.moneyIn ? `+${fmtCents(-r.amount)}` : fmtCents(r.amount)}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                      <span className="mono" style={{ fontSize: 12.5, color: "#8E9AAD" }}>{shortDate(r.date)}</span>
                      {r.dup && <span className="badge warn">Already added?</span>}
                      {r.moneyIn && <span className="badge in">Money in{r.include ? " — counts as refund" : ""}</span>}
                      {r.via === "rule" && <span className="badge">Remembered</span>}
                      {r.via === "guess" && <span className="badge">Guessed</span>}
                      <CategorySelect value={r.categoryId} categories={categories} onChange={(v) => setRowCategory(r.key, v)} label="Category" className="field-input review-select" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className="text-btn" onClick={() => setStep("map")}>Back</button>
              <span style={{ fontSize: 13, color: "#9AA6BA", marginLeft: "auto" }}>
                {chosen.length} selected · {fmtCents(chosen.reduce((s, r) => s + r.amount, 0))}
              </span>
              <button type="button" className="text-btn primary" disabled={chosen.length === 0} onClick={finish}>
                Import {chosen.length}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SpendingPage({ transactions, setTransactions, rules, setRules, categories, share, saveStatus }) {
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const [filterCat, setFilterCat] = useState(null);
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState(null);
  const stats = useMemo(() => monthStats(transactions, categories, monthKey, share), [transactions, categories, monthKey, share]);
  const isCurrent = monthKey === currentMonthKey();
  const daysLeft = isCurrent ? daysInMonth(monthKey) - new Date().getDate() + 1 : 0; // including today

  const addTx = (tx) => {
    setTransactions((ts) => [...ts, tx]);
    setMonthKey(tx.date.slice(0, 7));
  };
  const updateTx = (id, patch) => setTransactions((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const deleteTx = (id) => {
    const idx = transactions.findIndex((t) => t.id === id);
    const tx = transactions[idx];
    setTransactions((ts) => ts.filter((t) => t.id !== id));
    setToast({ text: `Deleted ${fmtCents(tx.amount)}${tx.description ? ` (${tx.description})` : ""}.`, undo: () => setTransactions((ts) => [...ts.slice(0, idx), tx, ...ts.slice(idx)]) });
  };
  const onImport = (txs, learned, skipped) => {
    setTransactions((ts) => [...ts, ...txs]);
    if (learned.length) setRules((rs) => learnRules(rs, learned));
    setImporting(false);
    const ids = new Set(txs.map((t) => t.id));
    const months = [...new Set(txs.map((t) => t.date.slice(0, 7)))].sort();
    if (months.length) setMonthKey(months[months.length - 1]);
    const extra = [skipped.skippedDup && `${skipped.skippedDup} possible duplicates`, skipped.skippedIn && `${skipped.skippedIn} money-in rows`].filter(Boolean).join(" and ");
    setToast({
      text: `Imported ${txs.length} purchase${txs.length === 1 ? "" : "s"}${extra ? `; skipped ${extra}` : ""}.`,
      undo: () => setTransactions((ts) => ts.filter((t) => !ids.has(t.id))),
    });
  };

  return (
    <div className="page-fade" style={{ maxWidth: 1120, margin: "0 auto", position: "relative" }}>
      <PageHeader
        eyebrow="Spending"
        saveStatus={saveStatus}
        title={
          <>
            You've spent <span style={{ color: ACCENT }}>{fmt(stats.total)}</span>{isCurrent ? " this month" : ` in ${monthLabel(monthKey)}`}
          </>
        }
        subtitle={
          stats.plannedMonthly > 0
            ? `Shared bills count at your share. ${fmt(stats.spentMonthly)} of the ${fmt(stats.plannedMonthly)} you planned for monthly categories — ${
                stats.leftMonthly >= 0 ? `${fmt(stats.leftMonthly)} left` : `${fmt(-stats.leftMonthly)} over`
              }${isCurrent ? `, ${daysLeft} day${daysLeft === 1 ? "" : "s"} left including today` : ""}.`
            : "Set up categories on the Budget tab to compare spending with a plan."
        }
      />

      <QuickAddForm categories={categories} share={share} onAdd={addTx} />

      <div className="month-bar fade-up">
        <button type="button" className="icon-btn" onClick={() => setMonthKey((k) => shiftMonth(k, -1))} aria-label="Previous month">‹</button>
        <span style={{ fontSize: 16, fontWeight: 600, minWidth: 150, textAlign: "center" }}>{monthLabel(monthKey)}</span>
        <button type="button" className="icon-btn" onClick={() => setMonthKey((k) => shiftMonth(k, 1))} aria-label="Next month">›</button>
        {!isCurrent && <button type="button" className="link-btn" style={{ padding: 0 }} onClick={() => setMonthKey(currentMonthKey())}>This month</button>}
        <button type="button" className="text-btn" onClick={() => setImporting(true)} style={{ marginLeft: "auto" }}>⬆ Import bank CSV</button>
      </div>

      <MonthProgress stats={stats} monthKey={monthKey} onPick={setFilterCat} activeId={filterCat} />

      <TransactionList
        transactions={transactions}
        categories={categories}
        share={share}
        monthKey={monthKey}
        filterCat={filterCat}
        setFilterCat={setFilterCat}
        updateTx={updateTx}
        deleteTx={deleteTx}
      />

      {importing && (
        <ImportWizard categories={categories} transactions={transactions} rules={rules} onImport={onImport} onClose={() => setImporting(false)} />
      )}
      <UndoToast
        toast={toast}
        onUndo={() => {
          toast.undo();
          setToast(null);
        }}
        onClose={() => setToast(null)}
      />
    </div>
  );
}

// ---- Home: this month at a glance ----

function OverviewPage({ transactions, setTransactions, categories, share, budget, goTo, saveStatus }) {
  const key = currentMonthKey();
  const stats = useMemo(() => monthStats(transactions, categories, key, share), [transactions, categories, key, share]);
  const [toast, setToast] = useState(null);
  const daysLeft = daysInMonth(key) - new Date().getDate() + 1; // including today
  const perDay = stats.leftMonthly > 0 ? stats.leftMonthly / daysLeft : 0;
  const attention = stats.rows
    .map((r) => ({ ...r, status: paceStatus(r, stats.elapsed, key) }))
    .filter((r) => r.status !== "ok")
    .sort((a, b) => (a.status === b.status ? b.spent / (b.planned || 1) - a.spent / (a.planned || 1) : a.status === "over" ? -1 : 1))
    .slice(0, 5);
  const recent = [...transactions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 5);

  const addTx = (tx) => {
    setTransactions((ts) => [...ts, tx]);
    setToast({ text: `Added ${fmtCents(tx.amount)}.`, undo: () => setTransactions((ts) => ts.filter((t) => t.id !== tx.id)) });
  };

  return (
    <div className="page-fade" style={{ maxWidth: 1120, margin: "0 auto", position: "relative" }}>
      <PageHeader
        eyebrow={monthLabel(key)}
        saveStatus={saveStatus}
        title={
          stats.plannedMonthly > 0 ? (
            <>
              <span style={{ color: stats.leftMonthly >= 0 ? ACCENT : RED }}>{fmt(Math.abs(stats.leftMonthly))}</span>{" "}
              {stats.leftMonthly >= 0 ? "left to spend this month" : "over plan this month"}
            </>
          ) : (
            "Welcome"
          )
        }
        subtitle={
          stats.plannedMonthly > 0
            ? `Spent ${fmt(stats.spentMonthly)} of ${fmt(stats.plannedMonthly)} planned · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left including today${
                perDay > 0 ? ` · about ${fmt(perDay)}/day` : ""
              }`
            : "Start on the Budget tab: enter your incomes and what you spend each month."
        }
      />

      {stats.plannedMonthly > 0 && (
        <div className="fade-up" style={{ marginBottom: 18 }}>
          <ProgressBar
            spent={stats.spentMonthly}
            planned={stats.plannedMonthly}
            elapsed={stats.elapsed}
            status={stats.spentMonthly > stats.plannedMonthly ? "over" : stats.spentMonthly / stats.plannedMonthly > stats.elapsed + 0.1 ? "ahead" : "ok"}
            label={`Spent ${fmt(stats.spentMonthly)} of ${fmt(stats.plannedMonthly)}`}
          />
        </div>
      )}

      <div className="overview-grid">
        <QuickAddForm categories={categories} share={share} onAdd={addTx} compact />

        <div className="panel fade-up">
          <CornerBrackets />
          <div className="panel-title">Needs attention</div>
          {attention.length === 0 ? (
            <div style={{ fontSize: 13.5, color: "#9AA6BA" }}>
              {stats.count === 0 ? "No purchases logged yet this month." : "✓ Every category is on track."}
            </div>
          ) : (
            attention.map((r) => (
              <div key={r.category.id} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
                  <span>{r.category.name}</span>
                  <span className="mono" style={{ color: PACE_COLORS[r.status] }}>
                    {r.status === "over" ? `${fmt(r.spent - r.planned)} over` : `${Math.round((r.spent / r.planned) * 100)}% used`}
                  </span>
                </div>
                <ProgressBar spent={r.spent} planned={r.planned} elapsed={r.yearly ? 0 : stats.elapsed} status={r.status} label={r.category.name} />
              </div>
            ))
          )}
          {stats.uncategorized > 0 && (
            <div style={{ fontSize: 13, color: "#FFC145", marginTop: 6 }}>{fmt(stats.uncategorized)} uncategorised — sort it on the Spending tab.</div>
          )}
        </div>

        <div className="panel fade-up">
          <CornerBrackets />
          <div className="panel-title">Recent purchases</div>
          {recent.length === 0 && <div style={{ fontSize: 13.5, color: "#9AA6BA" }}>Nothing yet — add one, or import from your bank on the Spending tab.</div>}
          {recent.map((t) => (
            <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "6px 0", borderBottom: "1px solid rgba(51,214,255,0.08)" }}>
              <span className="mono" style={{ fontSize: 12.5, color: "#8E9AAD", width: 52, flexShrink: 0 }}>{shortDate(t.date)}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t.description || categoryName(t.categoryId, categories)}
              </span>
              <span className="mono" style={{ fontSize: 13.5 }}>{fmtCents(t.amount)}</span>
            </div>
          ))}
          <button type="button" className="link-btn" onClick={() => goTo("spending")}>See all spending →</button>
        </div>

        <div className="panel fade-up">
          <CornerBrackets />
          <div className="panel-title">Your plan</div>
          <div style={{ fontSize: 14, color: "#B9C4D6", lineHeight: 1.7 }}>
            Your take-home <span className="mono" style={{ float: "right", color: "#E7ECF2" }}>{fmt(budget.monthlyNet)}/mo</span>
            <br />
            Your planned spending <span className="mono" style={{ float: "right", color: "#E7ECF2" }}>{fmt(budget.expenseTotal)}/mo</span>
            <br />
            Left for savings{" "}
            <span className="mono" style={{ float: "right", color: budget.leftover >= 0 ? GREEN : RED }}>{fmt(budget.leftover)}/mo</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <button type="button" className="text-btn" onClick={() => goTo("budget")}>Edit budget</button>
            <button type="button" className="text-btn" onClick={() => goTo("savings")}>Plan savings →</button>
          </div>
        </div>
      </div>

      <UndoToast toast={toast} onUndo={() => { toast.undo(); setToast(null); }} onClose={() => setToast(null)} />
    </div>
  );
}

function RulesPanel({ rules, setRules, categories }) {
  const valid = rules.filter((r) => categories.some((c) => c.id === r.categoryId));
  return (
    <Panel title="Auto-categorise rules">
      <p style={{ margin: "0 0 10px", fontSize: 13, lineHeight: 1.5, color: "#9AA6BA" }}>
        Learned when you pick a category during a bank import. Future imports put matching purchases in the same
        category automatically.
      </p>
      {valid.length === 0 && <div style={{ fontSize: 13.5, color: "#8E9AAD" }}>No rules yet.</div>}
      {valid.map((r) => (
        <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0", fontSize: 13.5 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            "<span className="mono">{r.match}</span>" → {categoryName(r.categoryId, categories)}
          </span>
          <button type="button" className="icon-btn" aria-label={`Delete rule for ${r.match}`} onClick={() => setRules((rs) => rs.filter((x) => x.id !== r.id))}>✕</button>
        </div>
      ))}
    </Panel>
  );
}

// ---- Forecast tab ----

const shortMonth = (key) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
};
const fmtK = (v) => (Math.abs(v) >= 1000 ? `${v < 0 ? "-" : ""}$${Math.round(Math.abs(v) / 1000)}k` : fmt(v));

// Width of an element in CSS pixels, kept up to date — lets charts draw at their real
// size so text stays readable instead of being scaled down on phones.
function useElementWidth(fallback = 700) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width) || fallback);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [ref, width];
}

function CashChart(props) {
  const [ref, width] = useElementWidth();
  return (
    <div ref={ref} style={{ width: "100%" }}>
      <CashChartSvg {...props} W={Math.max(280, width)} />
    </div>
  );
}

function CashChartSvg({ result, compare, floor, selected, onSelect, compareName, W }) {
  const H = W < 500 ? 220 : 260, PL = 52, PR = 10, PT = 12, PB = 28;
  const rows = result.rows;
  const n = rows.length;
  if (!n) return null;
  const vals = [...rows.map((r) => r.balance), ...(compare ? compare.rows.map((r) => r.balance) : []), floor || 0, 0];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 1) hi = lo + 1;
  const padv = (hi - lo) * 0.08;
  lo -= padv;
  hi += padv;
  const x = (i) => PL + (n === 1 ? (W - PL - PR) / 2 : (i / (n - 1)) * (W - PL - PR));
  const y = (v) => PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB);
  const line = (rs) => rs.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r.balance).toFixed(1)}`).join(" ");
  const ticks = d3.ticks(lo, hi, 4);
  // roughly one month label per 70px so they never collide
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - PL - PR) / 70))));
  const step = n > 1 ? (W - PL - PR) / (n - 1) : W;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ width: "100%", height: "auto", display: "block", touchAction: "pan-y" }} role="img" aria-label="Projected cash balance by month">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke={t === 0 ? "rgba(231,236,242,0.35)" : "rgba(51,214,255,0.1)"} />
          <text x={PL - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="#8E9AAD" className="mono">{fmtK(t)}</text>
        </g>
      ))}
      {floor > 0 && (
        <g>
          <line x1={PL} x2={W - PR} y1={y(floor)} y2={y(floor)} stroke={RED} strokeDasharray="6 5" strokeWidth={1.5} opacity={0.8} />
          <text x={W - PR} y={y(floor) - 6} textAnchor="end" fontSize={12} fill={RED}>safety line</text>
        </g>
      )}
      {compare && <path d={line(compare.rows)} fill="none" stroke="#FFC145" strokeWidth={2} strokeDasharray="5 4" />}
      <path d={`${line(rows)} L${x(n - 1)},${y(lo)} L${x(0)},${y(lo)} Z`} fill="rgba(51,214,255,0.08)" />
      <path d={line(rows)} fill="none" stroke={ACCENT} strokeWidth={2.5} style={{ filter: `drop-shadow(0 0 4px ${ACCENT})` }} />
      {rows.map((r, i) => (
        <circle key={r.key} cx={x(i)} cy={y(r.balance)} r={selected === i ? 6 : 3} fill={r.balance < (floor || 0) ? RED : ACCENT} stroke="#05070A" strokeWidth={1.5} />
      ))}
      {rows.map((r, i) =>
        i % labelEvery === 0 || i === n - 1 ? (
          <text key={`l${r.key}`} x={x(i)} y={H - 8} textAnchor={i === n - 1 ? "end" : i === 0 ? "start" : "middle"} fontSize={12} fill="#8E9AAD">{shortMonth(r.key)}</text>
        ) : null
      )}
      {selected != null && <line x1={x(selected)} x2={x(selected)} y1={PT} y2={H - PB} stroke="rgba(231,236,242,0.4)" />}
      {/* invisible hit areas so a tap or hover anywhere in a month's column selects it */}
      {rows.map((r, i) => (
        <rect
          key={`h${r.key}`}
          x={x(i) - step / 2}
          y={PT}
          width={step}
          height={H - PT - PB}
          fill="transparent"
          style={{ cursor: "pointer" }}
          onMouseEnter={() => onSelect(i)}
          onClick={() => onSelect(i)}
        >
          <title>{`${monthLabel(r.key)}: ${fmt(r.balance)}${compare ? ` (${compareName}: ${fmt(compare.rows[i]?.balance ?? 0)})` : ""}`}</title>
        </rect>
      ))}
    </svg>
  );
}

function EventEditor({ ev, people, update, onDelete, onDone }) {
  const dirOut = ev.amount < 0 || (ev.amount === 0 && ev.kind !== "income");
  const setAmount = (abs, out) => update({ amount: out ? -Math.abs(abs) : Math.abs(abs) });
  return (
    <div className="editor" style={{ marginLeft: 0 }}>
      <div className="editor-grid">
        <div>
          <label className="field-label" htmlFor={`evk-${ev.id}`}>Kind</label>
          <select id={`evk-${ev.id}`} className="field-input" value={ev.kind} onChange={(e) => update({ kind: e.target.value, endMonth: e.target.value === "oneoff" ? null : ev.endMonth })}>
            <option value="oneoff">One-off (happens once)</option>
            <option value="recurring">Monthly change (e.g. a new payment)</option>
            <option value="income">Income change (raise, leave…)</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`evn-${ev.id}`}>Name</label>
          <input id={`evn-${ev.id}`} type="text" className="field-input" value={ev.name} placeholder="e.g. Car payment" onChange={(e) => update({ name: e.target.value })} />
        </div>
        <div>
          <label className="field-label" htmlFor={`evm-${ev.id}`}>{ev.kind === "oneoff" ? "Month" : "Starts"}</label>
          <input id={`evm-${ev.id}`} type="month" className="field-input" value={ev.month} onChange={(e) => e.target.value && update({ month: e.target.value })} />
        </div>
        {ev.kind !== "oneoff" && (
          <div>
            <label className="field-label" htmlFor={`eve-${ev.id}`}>Ends (optional)</label>
            <input id={`eve-${ev.id}`} type="month" className="field-input" value={ev.endMonth || ""} min={ev.month} onChange={(e) => update({ endMonth: e.target.value || null })} />
          </div>
        )}
        {ev.kind === "income" ? (
          <>
            <div>
              <label className="field-label" htmlFor={`evp-${ev.id}`}>Who</label>
              <select id={`evp-${ev.id}`} className="field-input" value={ev.person} onChange={(e) => update({ person: e.target.value })}>
                {people.map((p, i) => (
                  <option key={p.id} value={p.id}>{personLabel(p, i)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor={`evs-${ev.id}`}>New salary per year (before tax)</label>
              <MoneyInput id={`evs-${ev.id}`} value={ev.salary} step={1000} onChange={(v) => update({ salary: v })} label="New salary" />
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="field-label" htmlFor={`evd-${ev.id}`}>Money</label>
              <select id={`evd-${ev.id}`} className="field-input" value={dirOut ? "out" : "in"} onChange={(e) => setAmount(ev.amount, e.target.value === "out")}>
                <option value="out">Goes out (a cost)</option>
                <option value="in">Comes in (income, savings)</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor={`eva-${ev.id}`}>{ev.kind === "recurring" ? "Amount per month" : "Amount"}</label>
              <MoneyInput id={`eva-${ev.id}`} value={Math.abs(ev.amount)} step={50} onChange={(v) => setAmount(v, dirOut)} label="Amount" />
            </div>
          </>
        )}
      </div>
      {ev.kind === "income" && (
        <div style={{ fontSize: 12.5, color: "#8E9AAD", marginTop: 8 }}>
          Take-home on {fmt(ev.salary)}: about {fmt(calcNet(ev.salary).monthlyNet)}/mo. {ev.endMonth ? "Pay goes back to normal after the end month." : "Lasts for the rest of the forecast."}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" className="text-btn" onClick={onDone}>Done</button>
        <button type="button" className="text-btn danger" onClick={onDelete} style={{ marginLeft: "auto" }}>Delete</button>
      </div>
    </div>
  );
}

// Short summary for the event list (the start month is already shown beside it).
function describeEvent(e, people) {
  if (e.kind === "oneoff") return e.amount >= 0 ? "money in" : "money out";
  const when = e.endMonth ? `until ${shortMonth(e.endMonth)}` : "ongoing";
  if (e.kind === "income") {
    const i = people.findIndex((p) => p.id === e.person);
    return `${i >= 0 ? personLabel(people[i], i) : "Partner"} earns ${fmt(e.salary)}/yr · ${when}`;
  }
  return `${e.amount >= 0 ? "+" : "−"}${fmt(Math.abs(e.amount))}${e.kind === "recurring" ? "/mo" : ""} · ${when}`;
}

function ForecastPage({ forecast: f, setForecast, household, categories, transactions, holdings, saveStatus, goTo }) {
  const [selected, setSelected] = useState(null);
  const [openEvent, setOpenEvent] = useState(null);
  const [rateCase, setRateCase] = useState("base");
  const [real, setReal] = useState(false);
  const scenario = f.scenarios.find((s) => s.id === f.activeId) || f.scenarios[0];
  const compareScenario = f.scenarios.find((s) => s.id === f.compareId) || null;
  const floor = f.floor ?? suggestedFloor(categories, incomeShare(household.people));
  const inputs = { household, categories, transactions, holdings, forecast: f };
  const result = useMemo(() => runForecast({ ...inputs, events: scenario.events }), [household, categories, transactions, holdings, f, scenario]);
  const compare = useMemo(() => (compareScenario ? runForecast({ ...inputs, events: compareScenario.events }) : null), [household, categories, transactions, holdings, f, compareScenario]);

  const set = (patch) => setForecast((x) => ({ ...x, ...patch }));
  const setScenario = (id, patch) => setForecast((x) => ({ ...x, scenarios: x.scenarios.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const setEvents = (fn) => setScenario(scenario.id, { events: fn(scenario.events) });
  const addEvent = () => {
    const ev = normalizeEvent({ kind: "oneoff", name: "", month: shiftMonth(currentMonthKey(), 2), amount: -1000, person: "a", salary: household.people[0].gross });
    setEvents((es) => [...es, ev]);
    setOpenEvent(ev.id);
  };
  const copyScenario = () => {
    const copy = { id: newId("s"), name: `${scenario.name} (copy)`, events: scenario.events.map((e) => ({ ...e, id: newId("e") })) };
    setForecast((x) => ({ ...x, scenarios: [...x.scenarios, copy], compareId: x.activeId, activeId: copy.id }));
  };
  const deleteScenario = () => {
    if (f.scenarios.length < 2) return;
    if (!window.confirm(`Delete the scenario "${scenario.name}" and its events?`)) return;
    setForecast((x) => {
      const rest = x.scenarios.filter((s) => s.id !== scenario.id);
      return { ...x, scenarios: rest, activeId: rest[0].id, compareId: x.compareId === scenario.id || x.compareId === rest[0].id ? null : x.compareId };
    });
  };

  const low = result.low;
  const belowFloor = result.rows.filter((r) => r.balance < floor);
  const sel = selected != null ? result.rows[selected] : null;
  const noStart = f.startBalance == null;
  const mult = SCENARIOS[rateCase].mult;
  const startCash = f.startBalance ?? 0;
  const deflate = (v, years) => (real ? v / Math.pow(1 + INFLATION, years) : v);

  return (
    <div className="page-fade" style={{ maxWidth: 1120, margin: "0 auto", position: "relative" }}>
      <PageHeader
        eyebrow={`Forecast · ${scenario.name}`}
        saveStatus={saveStatus}
        title={
          low.balance < 0 ? (
            <>
              Cash runs out: <span style={{ color: RED }}>{fmt(low.balance)}</span> by {monthLabel(low.key)}
            </>
          ) : (
            <>
              <span style={{ color: ACCENT }}>{fmt(result.end)}</span> in cash by {monthLabel(shiftMonth(currentMonthKey(), f.horizon))}
            </>
          )
        }
        subtitle={
          belowFloor.length
            ? `Dips below your ${fmt(floor)} safety line in ${belowFloor.length} month${belowFloor.length === 1 ? "" : "s"} — lowest ${fmt(low.balance)} in ${monthLabel(low.key)}.`
            : `Stays above your ${fmt(floor)} safety line the whole time. Lowest point: ${fmt(low.balance)} in ${monthLabel(low.key)}.`
        }
      />

      <div className="panel fade-up" style={{ marginBottom: 16 }}>
        <CornerBrackets />
        <div className="panel-title">Starting point</div>
        <div className="editor-grid">
          <div>
            <label className="field-label" htmlFor="fc-start">Cash in chequing & everyday savings today</label>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="mono" style={{ color: ACCENT }}>$</span>
              <MoneyInput id="fc-start" value={f.startBalance ?? 0} step={100} onChange={(v) => set({ startBalance: v })} label="Cash today" />
            </div>
            {noStart && <div style={{ fontSize: 12.5, color: "#FFC145", marginTop: 4 }}>Enter this so the forecast starts from your real balance.</div>}
          </div>
          <div>
            <label className="field-label" htmlFor="fc-floor">Safety line (don't go below)</label>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="mono" style={{ color: ACCENT }}>$</span>
              <MoneyInput id="fc-floor" value={floor} step={500} onChange={(v) => set({ floor: v })} label="Safety line" />
            </div>
            {f.floor == null && <div style={{ fontSize: 12.5, color: "#8E9AAD", marginTop: 4 }}>Suggested: 3 months of fixed bills.</div>}
          </div>
          <div>
            <label className="field-label" htmlFor="fc-h">Look ahead</label>
            <select id="fc-h" className="field-input" value={f.horizon} onChange={(e) => set({ horizon: Number(e.target.value) })}>
              <option value={12}>12 months</option>
              <option value={24}>2 years</option>
              <option value={36}>3 years</option>
            </select>
          </div>
        </div>
        <label className="check-row" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={f.useActuals} onChange={(e) => set({ useActuals: e.target.checked })} />
          Use our recent spending for categories that vary
        </label>
        <div style={{ fontSize: 12.5, color: "#8E9AAD", lineHeight: 1.5 }}>
          Each month: {fmt(result.rows[0]?.income ?? 0)} take-home − {fmt(result.spending)} spending − {fmt(result.contrib)} into savings accounts
          {result.usedAverage.length > 0
            ? ` (${result.usedAverage.length} categor${result.usedAverage.length === 1 ? "y uses" : "ies use"} your 3-month average)`
            : f.useActuals
            ? " (log 3 full months of spending to use real averages)"
            : ""}
          .{" "}
          <button type="button" className="link-btn" style={{ padding: 0, minHeight: 0 }} onClick={() => goTo("savings")}>Savings contributions →</button>
        </div>
      </div>

      <div className="panel fade-up" style={{ marginBottom: 16 }}>
        <CornerBrackets />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 10 }}>
          <div style={{ flex: "1 1 180px" }}>
            <label className="field-label" htmlFor="fc-sc">Scenario</label>
            <select id="fc-sc" className="field-input" value={scenario.id} onChange={(e) => set({ activeId: e.target.value, compareId: f.compareId === e.target.value ? null : f.compareId })}>
              {f.scenarios.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div style={{ flex: "1 1 180px" }}>
            <label className="field-label" htmlFor="fc-cmp">Compare with</label>
            <select id="fc-cmp" className="field-input" value={f.compareId || ""} onChange={(e) => set({ compareId: e.target.value || null })}>
              <option value="">Nothing</option>
              {f.scenarios.filter((s) => s.id !== scenario.id).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <button type="button" className="text-btn" onClick={copyScenario} title="Copy this scenario so you can try changes without losing it">Copy as new what-if</button>
        </div>

        <CashChart result={result} compare={compare} floor={floor} selected={selected} onSelect={setSelected} compareName={compareScenario?.name} />
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 6 }}>
          <LegendChip color={ACCENT} label={scenario.name} />
          {compareScenario && <LegendChip color="#FFC145" label={`${compareScenario.name} (dashed)`} />}
          <LegendChip color={RED} label="Safety line" />
        </div>

        <div className="month-detail" aria-live="polite">
          {sel ? (
            <>
              <strong>{monthLabel(sel.key)}</strong>: end with <span className="mono" style={{ color: sel.balance < floor ? RED : "#E7ECF2" }}>{fmt(sel.balance)}</span>
              {compare && <> (vs <span className="mono" style={{ color: "#FFC145" }}>{fmt(compare.rows[selected].balance)}</span>)</>}
              <div style={{ color: "#9AA6BA", marginTop: 4 }}>
                +{fmt(sel.income)} take-home − {fmt(sel.spending)} spending − {fmt(sel.contrib)} savings
                {sel.eventFlow !== 0 && ` ${sel.eventFlow > 0 ? "+" : "−"} ${fmt(Math.abs(sel.eventFlow))} events`} ={" "}
                <span style={{ color: sel.flow >= 0 ? GREEN : RED }}>{sel.flow >= 0 ? "+" : ""}{fmt(sel.flow)}</span>
              </div>
              {sel.notes.length > 0 && <div style={{ color: "#8E9AAD", marginTop: 2 }}>{sel.notes.join(" · ")}</div>}
            </>
          ) : (
            <span style={{ color: "#8E9AAD" }}>Tap or hover a month on the chart for its details.</span>
          )}
        </div>
      </div>

      <div className="panel fade-up" style={{ marginBottom: 16 }}>
        <CornerBrackets />
        <div className="panel-title" style={{ marginBottom: 4 }}>What's coming up</div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
          <div style={{ flex: "1 1 200px" }}>
            <label className="field-label" htmlFor="fc-name">Scenario name</label>
            <input id="fc-name" type="text" className="field-input" value={scenario.name} onChange={(e) => setScenario(scenario.id, { name: e.target.value })} />
          </div>
          {f.scenarios.length > 1 && (
            <button type="button" className="text-btn danger" onClick={deleteScenario}>Delete scenario</button>
          )}
        </div>
        <div style={{ fontSize: 12.5, color: "#8E9AAD", marginBottom: 8 }}>
          Raises, a new car payment, a vacation, parental leave — anything that changes your cash on top of the normal monthly budget.
        </div>
        {scenario.events.length === 0 && <div style={{ fontSize: 13.5, color: "#9AA6BA", padding: "6px 0" }}>No events yet.</div>}
        {[...scenario.events]
          .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))
          .map((e) => {
            const open = openEvent === e.id;
            return (
              <div key={e.id} className={`tx-row${open ? " is-open" : ""}`}>
                <button type="button" className="tx-main" onClick={() => setOpenEvent(open ? null : e.id)} aria-expanded={open}>
                  <span className="tx-date mono" style={{ width: 64 }}>{shortMonth(e.month)}</span>
                  <span className="tx-text">
                    <span className="tx-desc">{e.name || EVENT_KINDS[e.kind]}</span>
                    <span className="tx-meta" style={{ color: "#8E9AAD" }}>{EVENT_KINDS[e.kind]} · {describeEvent(e, household.people)}</span>
                  </span>
                  <span className="tx-amt mono" style={{ color: e.kind === "income" ? ACCENT : e.amount >= 0 ? GREEN : "#E7ECF2" }}>
                    {e.kind === "income" ? fmtK(e.salary) : `${e.amount >= 0 ? "+" : "−"}${fmt(Math.abs(e.amount))}`}
                  </span>
                </button>
                {open && (
                  <EventEditor
                    ev={e}
                    people={household.people}
                    update={(patch) => setEvents((es) => es.map((x) => (x.id === e.id ? normalizeEvent({ ...x, ...patch }) : x)))}
                    onDelete={() => { setEvents((es) => es.filter((x) => x.id !== e.id)); setOpenEvent(null); }}
                    onDone={() => setOpenEvent(null)}
                  />
                )}
              </div>
            );
          })}
        <div style={{ marginTop: 10 }}>
          <button type="button" className="text-btn" onClick={addEvent}>+ Add event</button>
        </div>
      </div>

      <div className="panel fade-up">
        <CornerBrackets />
        <div className="panel-title" style={{ marginBottom: 4 }}>Net worth over the long run</div>
        <div style={{ fontSize: 12.5, color: "#8E9AAD", marginBottom: 10, lineHeight: 1.5 }}>
          Cash from this forecast plus your savings accounts (Savings tab) growing at their assumed rates. Illustrative only — returns vary and aren't guaranteed.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 12 }}>
          <div className="seg" role="group" aria-label="Market returns">
            {Object.entries(SCENARIOS).map(([k, s]) => (
              <button key={k} type="button" aria-pressed={rateCase === k} onClick={() => setRateCase(k)}>
                {k === "bear" ? "Weak" : k === "base" ? "Typical" : "Strong"} returns
              </button>
            ))}
          </div>
          <label className="check-row">
            <input type="checkbox" checked={real} onChange={(e) => setReal(e.target.checked)} />
            In today's dollars
          </label>
        </div>
        <div className="nw-grid">
          {[0, 1, 5, 10, 20, 30].map((yrs) => {
            const v = netWorthAt(yrs, { cashResult: result, startCash, holdings, rateMult: mult });
            return (
              <div key={yrs} className="nw-cell">
                <div style={{ fontSize: 12.5, color: "#8E9AAD" }}>{yrs === 0 ? "Today" : `In ${yrs} year${yrs === 1 ? "" : "s"}`}</div>
                <div className="mono" style={{ fontSize: 19, fontWeight: 700, color: v.total >= 0 ? (yrs ? ACCENT : "#E7ECF2") : RED }}>{fmtK(deflate(v.total, yrs))}</div>
                <div style={{ fontSize: 12, color: "#8E9AAD" }}>
                  {fmtK(deflate(v.cash, yrs))} cash · {fmtK(deflate(v.invest, yrs))} invested
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 12, color: "#8E9AAD", marginTop: 10, lineHeight: 1.5 }}>
          After the {f.horizon}-month forecast, cash keeps changing by your typical month ({result.steadyFlow >= 0 ? "+" : ""}{fmt(result.steadyFlow)}) and earns no interest. Not financial advice.
        </div>
      </div>
    </div>
  );
}

// ---- Page chrome shared by every tab ----

function SaveBadge({ status }) {
  const text = status === "error" ? "Not saved — storage full or blocked" : status === "pending" ? "Saving…" : "Saved on this device";
  const color = status === "error" ? RED : status === "pending" ? "#9AA6BA" : GREEN;
  return (
    <span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: color, boxShadow: `0 0 6px ${color}` }} />
      {text}
    </span>
  );
}

function PageHeader({ eyebrow, title, subtitle, saveStatus }) {
  return (
    <div className="fade-up" style={{ marginBottom: 22 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
        <span className="mono" style={{ fontSize: 12.5, letterSpacing: "0.1em", color: "#8E9AAD", textTransform: "uppercase" }}>
          {eyebrow}
        </span>
        {saveStatus && <SaveBadge status={saveStatus} />}
      </div>
      <h1 className="display" style={{ fontSize: "clamp(26px, 4vw, 42px)", fontWeight: 600, margin: 0, lineHeight: 1.1, letterSpacing: "-0.01em" }}>
        {title}
      </h1>
      <div
        aria-hidden="true"
        style={{
          height: 3,
          width: "100%",
          maxWidth: 560,
          marginTop: 12,
          background: `linear-gradient(90deg, ${ACCENT}, rgba(51,214,255,0.05))`,
          boxShadow: `0 0 14px 2px rgba(51,214,255,0.6), 0 0 38px 6px rgba(51,214,255,0.25)`,
        }}
      />
      {subtitle && <p style={{ margin: "12px 0 0", fontSize: 14.5, lineHeight: 1.5, color: "#B9C4D6", maxWidth: 680 }}>{subtitle}</p>}
    </div>
  );
}

// ---- Budget tab: income, categories, details ----

const personLabel = (p, i) => (p.name && p.name.trim()) || (i === 0 ? "You" : "Partner");
const pct = (f) => `${Math.round(f * 100)}%`;

// "Just me" / "Shared by take-home pay (you 58%)" / "Shared 50 / 50"
function splitLabel(split, share, short = false) {
  if (split === "income") return short ? `Split by income · you ${pct(share)}` : `Shared by take-home pay (you pay ${pct(share)})`;
  if (split === "even") return short ? "Split 50 / 50" : "Shared 50 / 50";
  return short ? "Just you" : "Just me";
}

// Number input that lets the field be emptied while typing (shows blank for 0).
function MoneyInput({ value, onChange, label, step = 1, className = "field-input mono", ...rest }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step={step}
      value={value ? Math.round(value * 100) / 100 : ""}
      placeholder="0"
      onChange={(e) => onChange(e.target.value === "" ? 0 : Math.max(0, Number(e.target.value) || 0))}
      aria-label={label}
      className={className}
      {...rest}
    />
  );
}

function TakeHomeOverride({ person, net, setPerson, who }) {
  return net.overridden ? (
    <div style={{ marginTop: 10 }}>
      <label className="field-label" htmlFor={`net-${person.id}`}>Actual take-home per month (from a payslip)</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="mono" style={{ color: ACCENT }}>$</span>
        <MoneyInput id={`net-${person.id}`} value={person.netOverride} step={50} onChange={(v) => setPerson({ netOverride: v > 0 ? v : null })} label={`${who} actual monthly take-home`} />
      </div>
      <button type="button" className="link-btn" onClick={() => setPerson({ netOverride: null })}>Use the tax estimate instead</button>
    </div>
  ) : (
    <button type="button" className="link-btn" onClick={() => setPerson({ netOverride: Math.round(net.estimatedMonthlyNet) })}>
      Know the exact take-home pay? Enter it
    </button>
  );
}

function IncomePanel({ household, setHousehold, budget }) {
  const setPerson = (id) => (patch) =>
    setHousehold((h) => ({ ...h, people: h.people.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const [me, partner] = household.people;
  const [myNet, partnerNet] = budget.nets;
  const sliderMax = Math.max(250000, me.gross);
  const fill = Math.min(100, (me.gross / sliderMax) * 100);
  const partnerName = personLabel(partner, 1);

  return (
    <div className="fade-up panel" style={{ marginBottom: 16 }}>
      <CornerBrackets />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))", gap: 14 }}>
        <div className="sub-card">
          <div className="panel-title" style={{ marginBottom: 4 }}>Your income</div>
          <label className="field-label" htmlFor="gross-a">Your salary per year, before tax</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="mono" style={{ color: ACCENT }}>$</span>
            <MoneyInput id="gross-a" value={me.gross} step={1000} onChange={(v) => setPerson("a")({ gross: v })} label="Your gross salary" />
          </div>
          <input
            type="range"
            min={0}
            max={sliderMax}
            step={500}
            value={me.gross}
            onChange={(e) => setPerson("a")({ gross: Number(e.target.value) })}
            className="salary-slider"
            style={{ marginTop: 12, background: `linear-gradient(to right, ${ACCENT} 0%, ${ACCENT} ${fill}%, rgba(51,214,255,0.18) ${fill}%, rgba(51,214,255,0.18) 100%)` }}
            aria-label="Your gross salary slider"
          />
          <div style={{ marginTop: 14, fontSize: 13.5, color: "#B9C4D6" }}>
            Take-home: <span className="mono" style={{ color: "#E7ECF2", fontWeight: 700, fontSize: 16 }}>{fmt(myNet.monthlyNet)}/mo</span>
            <div style={{ fontSize: 12.5, color: "#8E9AAD", marginTop: 3 }}>
              {myNet.overridden
                ? `Your figure (the tax estimate is ${fmt(myNet.estimatedMonthlyNet)}/mo)`
                : me.gross > 0
                ? `Estimated after ${((myNet.annualTax / me.gross) * 100).toFixed(1)}% Ontario tax, CPP & EI`
                : "No income entered"}
            </div>
          </div>
          <TakeHomeOverride person={me} net={myNet} setPerson={setPerson("a")} who="Your" />
        </div>

        <div className="sub-card">
          <div className="panel-title" style={{ marginBottom: 4 }}>Your partner</div>
          <div style={{ fontSize: 12.5, color: "#8E9AAD", lineHeight: 1.45, marginBottom: 4 }}>
            Only used to work out your share of bills you split by income (rent and the car).
          </div>
          <div className="editor-grid">
            <div>
              <label className="field-label" htmlFor="name-b">Name</label>
              <input id="name-b" type="text" className="field-input" value={partner.name} placeholder="Partner" onChange={(e) => setPerson("b")({ name: e.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor="gross-b">Their salary per year</label>
              <MoneyInput id="gross-b" value={partner.gross} step={1000} onChange={(v) => setPerson("b")({ gross: v })} label="Partner gross salary" />
            </div>
          </div>
          <div style={{ marginTop: 10, fontSize: 13, color: "#9AA6BA" }}>
            {partnerName}'s take-home: <span className="mono" style={{ color: "#E7ECF2" }}>{fmt(partnerNet.monthlyNet)}/mo</span>
            {partnerNet.overridden ? " (their figure)" : " (estimated)"}
          </div>
          <TakeHomeOverride person={partner} net={partnerNet} setPerson={setPerson("b")} who={partnerName} />
        </div>
      </div>

      <div className="share-banner">
        You earn <strong>{pct(budget.share)}</strong> of your combined take-home, so you pay{" "}
        <strong>{pct(budget.share)}</strong> of bills split by income.
        {budget.shared.count > 0 && (
          <>
            {" "}
            Of <span className="mono">{fmt(budget.shared.total)}/mo</span> in shared bills, your part is{" "}
            <span className="mono" style={{ color: ACCENT }}>{fmt(budget.shared.mine)}</span> and {partnerName}'s is{" "}
            <span className="mono">{fmt(budget.shared.partner)}</span>.
          </>
        )}
      </div>
    </div>
  );
}

function CategoryLedger({ budget, setCategories, hovered, setHovered, goTo }) {
  const [editingId, setEditingId] = useState(null);
  const update = (id, patch) => setCategories((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const remove = (id) => {
    const c = budget.categories.find((x) => x.id === id);
    if (!window.confirm(`Delete "${c?.name || "this category"}"?`)) return;
    setCategories((cs) => cs.filter((x) => x.id !== id));
    setEditingId(null);
  };
  const move = (id, dir) =>
    setCategories((cs) => {
      const i = cs.findIndex((c) => c.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const add = () => {
    const c = { id: newId(), name: "", amount: 0, freq: "monthly", type: "variable", split: "mine", group: "Other", avg: null };
    setCategories((cs) => [...cs, c]);
    setEditingId(c.id);
  };

  const rows = budget.categories.filter((d) => !d.isLeftover);
  const leftover = budget.categories.find((d) => d.isLeftover);
  const net = budget.monthlyNet;

  return (
    <div className="fade-up panel" style={{ flex: "1 1 340px", minWidth: 0 }}>
      <CornerBrackets />
      <div className="panel-title" style={{ marginBottom: 4 }}>Your monthly spending plan</div>
      <div style={{ fontSize: 12.5, color: "#8E9AAD", marginBottom: 10, lineHeight: 1.45 }}>
        For shared bills, type the <strong style={{ color: "#B9C4D6" }}>whole bill</strong> — your share is worked out for you. Tap ✎ to
        rename, change how it's split, make it yearly, or delete.
      </div>

      {rows.length === 0 && (
        <div style={{ fontSize: 13.5, color: "#9AA6BA", padding: "14px 4px" }}>No categories yet — add your first one below.</div>
      )}

      {rows.map((d, idx) => {
        const swatch = colorFor(d);
        const good = isGood(d);
        const delta = d.avg != null ? d.value - d.avg : 0;
        const editing = editingId === d.id;
        const perUnit = d.freq === "annual" ? "/yr" : "/mo";
        const shared = d.split !== "mine";
        return (
          <div
            key={d.id}
            className={`legend-row${hovered === d.id || editing ? " is-active" : ""}`}
            onMouseEnter={() => setHovered(d.id)}
            onMouseLeave={() => setHovered(null)}
            style={{ padding: "8px 6px", borderRadius: 3 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 1, background: swatch, boxShadow: `0 0 5px ${swatch}66`, flexShrink: 0 }} />
              <span className="cat-name" title={d.name}>
                {d.name || <span style={{ color: "#8E9AAD", fontStyle: "italic" }}>Unnamed</span>}
              </span>
              <span className="mono" style={{ color: "#8E9AAD", fontSize: 13 }}>$</span>
              <MoneyInput
                value={d.amount}
                step={d.freq === "annual" ? 50 : 5}
                onChange={(v) => update(d.id, { amount: v })}
                label={`${d.name || "Category"} ${shared ? "total bill" : "amount"} ${d.freq === "annual" ? "per year" : "per month"}`}
                className="row-input mono"
              />
              <span style={{ fontSize: 12, color: "#8E9AAD", width: 26 }}>{perUnit}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingId(editing ? null : d.id)}
                aria-expanded={editing}
                aria-label={`${editing ? "Close" : "Edit"} ${d.name || "category"}`}
                title={editing ? "Done" : "Edit"}
              >
                {editing ? "✓" : "✎"}
              </button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", paddingLeft: 18, marginTop: 3, fontSize: 12.5, color: "#8E9AAD" }}>
              {shared ? (
                <span>
                  {d.split === "even" ? "Split 50 / 50" : `Split by income`} → your share{" "}
                  <span className="mono" style={{ color: "#E7ECF2" }}>{fmt(d.value)}/mo</span> ({pct(d.fraction)})
                </span>
              ) : (
                d.freq === "annual" && <span>= <span className="mono" style={{ color: "#B9C4D6" }}>{fmt(d.value)}/mo</span></span>
              )}
              {net > 0 && <span>{((d.value / net) * 100).toFixed(1)}% of your take-home</span>}
              {d.avg != null && Math.round(delta) !== 0 && (
                <span style={{ color: good === null ? NEUTRAL : good ? GREEN : RED }} title={`Typical downtown Toronto amount for one person: ${fmt(d.avg)}/mo`}>
                  {delta > 0 ? "▲" : "▼"} {fmt(Math.abs(delta))} vs avg
                </span>
              )}
            </div>
            {editing && (
              <CategoryEditor
                category={d}
                share={budget.share}
                update={(patch) => update(d.id, patch)}
                onDelete={() => remove(d.id)}
                onMove={(dir) => move(d.id, dir)}
                isFirst={idx === 0}
                isLast={idx === rows.length - 1}
                onDone={() => setEditingId(null)}
              />
            )}
          </div>
        );
      })}

      <div style={{ padding: "10px 6px 4px" }}>
        <button type="button" className="text-btn" onClick={add}>+ Add category</button>
      </div>

      {leftover && (
        <div
          className={`legend-row${hovered === leftover.id ? " is-active" : ""}`}
          onMouseEnter={() => setHovered(leftover.id)}
          onMouseLeave={() => setHovered(null)}
          style={{ padding: "10px 6px", borderRadius: 3, marginTop: 6, borderTop: "1px solid rgba(51,214,255,0.18)" }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600 }}>
              <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 1, background: colorFor(leftover), flexShrink: 0 }} />
              {LEFTOVER_NAME}
            </span>
            <span className="mono" style={{ fontSize: 15, fontWeight: 700, color: leftover.value >= 0 ? "#E7ECF2" : RED }}>{fmt(leftover.value)}/mo</span>
          </div>
          {leftover.avg != null && (
            <div style={{ paddingLeft: 18, marginTop: 3, fontSize: 12.5, color: "#8E9AAD" }}>
              A typical Toronto renter on your income saves about {fmt(leftover.avg)}/mo
            </div>
          )}
          <div style={{ paddingLeft: 18, marginTop: 8 }}>
            <button type="button" className="text-btn" onClick={() => goTo("savings")}>Plan where it goes →</button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 6px 2px", marginTop: 6, borderTop: "1px solid rgba(51,214,255,0.18)", fontSize: 14 }}>
        <span>Your spending</span>
        <span className="mono">{fmt(budget.expenseTotal)}/mo</span>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 6px", fontSize: 14, fontWeight: 700 }}>
        <span>Your take-home pay</span>
        <span className="mono">{fmt(budget.monthlyNet)}/mo</span>
      </div>
    </div>
  );
}

function CategoryEditor({ category: c, share, update, onDelete, onMove, isFirst, isLast, onDone }) {
  const frac = splitFraction(c.split, share);
  const sliderMax = Math.max(500, c.amount * 2, c.avg && frac > 0 ? (c.avg / frac) * 2 : 0);
  const fill = Math.min(100, (c.amount / sliderMax) * 100);
  const nameRef = useRef(null);
  useEffect(() => {
    if (!c.name && nameRef.current) nameRef.current.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="editor">
      <label className="field-label" htmlFor={`name-${c.id}`}>Name</label>
      <input
        id={`name-${c.id}`}
        ref={nameRef}
        type="text"
        value={c.name}
        placeholder="e.g. Car insurance"
        onChange={(e) => update({ name: e.target.value })}
        className="field-input"
      />

      <div className="editor-grid">
        <div>
          <label className="field-label" htmlFor={`split-${c.id}`}>How it's split</label>
          <select id={`split-${c.id}`} className="field-input" value={c.split} onChange={(e) => update({ split: e.target.value })}>
            {Object.keys(SPLITS).map((k) => (
              <option key={k} value={k}>{splitLabel(k, share)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`freq-${c.id}`}>How often</label>
          <select id={`freq-${c.id}`} className="field-input" value={c.freq} onChange={(e) => update({ freq: e.target.value })}>
            <option value="monthly">Every month</option>
            <option value="annual">Once a year (spread over 12 months)</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`type-${c.id}`}>Kind of cost</label>
          <select id={`type-${c.id}`} className="field-input" value={c.type} onChange={(e) => update({ type: e.target.value })}>
            {Object.entries(CATEGORY_TYPES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor={`group-${c.id}`}>Group</label>
          <select id={`group-${c.id}`} className="field-input" value={c.group} onChange={(e) => update({ group: e.target.value })}>
            {GROUPS.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </div>
      </div>

      <label className="field-label" style={{ marginTop: 12 }}>
        Quick adjust ({c.split === "mine" ? "your amount" : "whole bill"}, {c.freq === "annual" ? "per year" : "per month"})
      </label>
      <input
        type="range"
        min={0}
        max={sliderMax}
        step={sliderMax > 5000 ? 50 : 5}
        value={c.amount}
        onChange={(e) => update({ amount: Number(e.target.value) })}
        className="cat-slider"
        style={{ width: "100%", ...sliderStyle(fill / 100, ACCENT) }}
        aria-label={`${c.name || "Category"} amount slider`}
      />

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
        <button type="button" className="text-btn" onClick={onDone}>Done</button>
        <button type="button" className="text-btn" onClick={() => onMove(-1)} disabled={isFirst} aria-label="Move up">↑</button>
        <button type="button" className="text-btn" onClick={() => onMove(1)} disabled={isLast} aria-label="Move down">↓</button>
        <button type="button" className="text-btn danger" onClick={onDelete} style={{ marginLeft: "auto" }}>Delete</button>
      </div>
    </div>
  );
}

// Detail line under the treemap for the tapped/hovered tile, so small tiles and
// truncated labels are still readable (and it works without a mouse).
function CategoryDetail({ category, monthlyNet }) {
  if (!category) {
    return (
      <div style={{ marginTop: 12, fontSize: 13, color: "#8E9AAD", minHeight: 40 }}>
        Tap or hover a tile to see its details.
      </div>
    );
  }
  const delta = category.avg != null ? category.value - category.avg : null;
  const good = isGood(category);
  const color = good === null ? "#B9C4D6" : good ? GREEN : RED;
  return (
    <div style={{ marginTop: 12, fontSize: 13.5, lineHeight: 1.5, minHeight: 40 }}>
      <strong style={{ color: "#E7ECF2" }}>{category.name || "Unnamed"}</strong>{" "}
      <span className="mono" style={{ color: "#E7ECF2" }}>{fmt(category.value)}/mo</span>
      {!category.isLeftover && category.split !== "mine" && (
        <span style={{ color: "#8E9AAD" }}> · your {pct(category.fraction)} of {fmt(category.full)}</span>
      )}
      {monthlyNet > 0 && <span style={{ color: "#8E9AAD" }}> · {((category.value / monthlyNet) * 100).toFixed(1)}% of your take-home</span>}
      {delta != null && (
        <span style={{ color }}>
          {" · "}
          {Math.round(delta) === 0
            ? "about the Toronto average"
            : `${fmt(Math.abs(delta))} ${delta > 0 ? "more" : "less"} than a typical Torontonian`}
        </span>
      )}
    </div>
  );
}

function exportHoldingsCSV(holdings, leftover) {
  const rows = [["Account", "Balance", "% of leftover", "Monthly contribution", "Room used"]];
  LEFTOVER_OPTIONS.forEach((opt) => {
    rows.push([
      opt.name,
      holdings.balances[opt.name] ?? 0,
      allocPctAt(holdings)[opt.name] ?? 0, // the stage running now
      Math.round(allocAmount(holdings, opt.name, leftover) * 100) / 100,
      holdings.roomUsed[opt.name] ?? 0,
    ]);
  });
  const csv = rows.map((r) => r.map((v) => `"${v}"`).join(",")).join("\n");
  downloadFile(`holdings_${todayISO()}.csv`, csv, "text/csv");
}

function SettingsPage({ saveStatus, holdings, leftover, exportBackup, importBackup, resetAll, resetCategories, rules, setRules, categories }) {
  const [message, setMessage] = useState(null); // { ok: boolean, text: string }

  const pickBackupFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!window.confirm("Restoring a backup replaces everything currently in the app. Continue?")) return;
      const ok = await importBackup(file);
      setMessage(ok ? { ok: true, text: `Restored from ${file.name}.` } : { ok: false, text: "That file isn't a Budget Telemetry backup." });
    };
    input.click();
  };

  const confirmTemplate = () => {
    if (!window.confirm("Replace all your budget categories with the Toronto starter set? Your incomes, spending log and savings are kept.")) return;
    resetCategories();
    setMessage({ ok: true, text: "Categories replaced with the Toronto starter set." });
  };

  const confirmReset = () => {
    if (!window.confirm("Erase all budget, spending and savings data on this device? Download a backup first if you might want it back.")) return;
    resetAll();
    setMessage({ ok: true, text: "All data cleared." });
  };

  return (
    <div className="page-fade" style={{ maxWidth: 760, margin: "0 auto", position: "relative" }}>
      <PageHeader
        eyebrow="Settings"
        saveStatus={saveStatus}
        title="Your data"
        subtitle="Everything is stored only in this browser on this device and saves automatically. Clearing your browser's site data erases it, so download a backup now and then."
      />

      <Panel title="Backup & restore">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button type="button" className="text-btn" onClick={exportBackup}>⬇ Download full backup</button>
          <button type="button" className="text-btn" onClick={pickBackupFile}>⬆ Restore from backup…</button>
          <button type="button" className="text-btn" onClick={() => exportHoldingsCSV(holdings, leftover)}>Export savings as CSV</button>
        </div>
        <p style={{ margin: "12px 0 0", fontSize: 13, lineHeight: 1.5, color: "#9AA6BA" }}>
          A backup is one .json file with your budget, spending and savings. Older holdings-only exports can be restored too.
          To move to another phone, download a backup here and restore it there.
        </p>
        {message && (
          <p role="status" style={{ margin: "12px 0 0", fontSize: 13.5, color: message.ok ? GREEN : RED }}>
            {message.ok ? "✓ " : "✕ "}
            {message.text}
          </p>
        )}
      </Panel>

      <RulesPanel rules={rules} setRules={setRules} categories={categories} />

      <Panel title="How the numbers work">
        <HowItWorks />
      </Panel>

      <Panel title="Start over">
        <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.5, color: "#9AA6BA" }}>
          Reload the Toronto starter categories (rent and vehicle sized to your current take-home pay), keeping
          everything else.
        </p>
        <button type="button" className="text-btn" onClick={confirmTemplate}>Use Toronto starter categories</button>
        <p style={{ margin: "18px 0 12px", fontSize: 13, lineHeight: 1.5, color: "#9AA6BA" }}>
          Or clear every saved number on this device and return the app to its defaults.
        </p>
        <button type="button" className="text-btn danger" onClick={confirmReset}>Erase all data</button>
      </Panel>
    </div>
  );
}

function HowItWorks() {
  return (
    <>
      <InfoSection title="Whose budget">
        This is your personal budget: your take-home pay against your share of costs. Your partner's income is only used
        to work out what share of income-split bills is yours.
      </InfoSection>
      <InfoSection title="Income">
        Take-home pay is estimated from salary using 2026 CRA federal brackets, Ontario brackets/surtax/health premium,
        CPP (incl. CPP2) and EI. If you know the real figure from a payslip, enter it instead — it replaces the estimate.
      </InfoSection>
      <InfoSection title="Splitting bills">
        Each category is either <strong style={{ color: "#E7ECF2" }}>just yours</strong>, <strong style={{ color: "#E7ECF2" }}>shared by take-home
        pay</strong> (if you earn 58% of the two incomes, you pay 58%), or <strong style={{ color: "#E7ECF2" }}>shared 50/50</strong>. For shared
        bills you enter — and log — the whole bill; the app works out your part. The starter set splits rent and the car by
        income, groceries 50/50, and everything else is yours. Yearly costs are spread over 12 months.
      </InfoSection>
      <InfoSection title="Starting amounts & colours">
        Categories start at what a typical person renting in downtown Toronto spends, except rent and the car, which start
        at 30% and 10% of your combined take-home. With comparisons on, <span style={{ color: GREEN }}>green ▼</span> means
        your share is below that typical amount and <span style={{ color: RED }}>red ▲</span> above — reversed for{" "}
        <strong style={{ color: "#E7ECF2" }}>leftover/savings</strong>. Grey means within about 3% or no comparison.
      </InfoSection>
      <InfoSection title="The tile chart" last>
        Each tile's area is its exact share of your take-home pay.
      </InfoSection>
    </>
  );
}

function CornerBrackets({ size = 12, color = ACCENT }) {
  const base = { position: "absolute", width: size, height: size, pointerEvents: "none" };
  return (
    <>
      <span style={{ ...base, top: -1, left: -1, borderTop: `2px solid ${color}`, borderLeft: `2px solid ${color}` }} />
      <span style={{ ...base, top: -1, right: -1, borderTop: `2px solid ${color}`, borderRight: `2px solid ${color}` }} />
      <span style={{ ...base, bottom: -1, left: -1, borderBottom: `2px solid ${color}`, borderLeft: `2px solid ${color}` }} />
      <span style={{ ...base, bottom: -1, right: -1, borderBottom: `2px solid ${color}`, borderRight: `2px solid ${color}` }} />
    </>
  );
}

function LegendChip({ color, label }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, color: "#B9C4D6" }}>
      <span style={{ width: 10, height: 10, background: color, boxShadow: `0 0 5px ${color}`, flexShrink: 0 }} />
      <span>{label}</span>
    </div>
  );
}


const rootEl = document.getElementById("root");
ReactDOM.createRoot(rootEl).render(<BudgetVoronoi />);
const boot = document.getElementById("boot");
if (boot) boot.remove();
