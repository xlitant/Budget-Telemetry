// Ledger tests. Contains NO financial data: the real fixture is read at run time from
// private/ (git-ignored); everything else is synthetic.
// Run:  node tests/run-tests.mjs       or open tests/ledger-tests.html via a local server.
(function (root) {
  async function runLedgerTests(L, example, expected) {
    const results = [];
    const test = async (name, fn) => {
      try {
        await fn();
        results.push({ name, ok: true });
      } catch (e) {
        results.push({ name, ok: false, error: e && e.message ? e.message : String(e) });
      }
    };
    const eq = (a, b, msg) => {
      const sa = JSON.stringify(a);
      const sb = JSON.stringify(b);
      if (sa !== sb) throw new Error(`${msg || "not equal"}\n  got:      ${sa}\n  expected: ${sb}`);
    };
    const ok = (c, msg) => {
      if (!c) throw new Error(msg || "assertion failed");
    };
    const clone = (x) => JSON.parse(JSON.stringify(x));

    // ---------- Real fixture ----------
    if (example && expected) {
      await test("fixture: validates (schema, fingerprints, reconciliation)", async () => {
        const v = await L.validateExport(example);
        ok(v.ok, v.errors.join("\n"));
      });
      await test("fixture: overall summary matches expected_results", () => eq(L.summarize(example.transactions), expected.overall));
      await test("fixture: by_month summaries match expected_results", () => {
        for (const [m, exp] of Object.entries(expected.by_month)) eq(L.summarize(example.transactions.filter((t) => t.transaction_date.startsWith(m))), exp, m);
      });
      await test("fixture: posted purchase / payment / distinct counts", () => {
        eq(example.transactions.filter((t) => t.status === "posted" && t.transaction_type === "purchase").length, expected.expected_posted_purchase_count);
        eq(example.transactions.filter((t) => t.transaction_type === "card_payment").length, expected.expected_payment_count);
        eq(new Set(example.transactions.map((t) => t.transaction_id)).size, expected.expected_distinct_transactions);
      });

      const imported = L.applyImport(L.emptyLedger(), example, L.planImport(L.emptyLedger(), example), { fileName: "example.json" }).ledger;

      await test("fixture: first import inserts every row", () => eq(imported.rows.length, expected.expected_distinct_transactions));
      await test("fixture: posted category totals by month match", () => {
        const mb = L.monthBreakdown(L.spendRows(imported, { status: "posted" }));
        for (const [m, cats] of Object.entries(expected.posted_category_totals_by_month)) {
          for (const [c, v] of Object.entries(cats)) eq((mb[m] && mb[m].byCategory[c]) || 0, v, `${m} ${c}`);
        }
      });
      await test("fixture: pending category totals match", () => {
        const mb = L.monthBreakdown(L.spendRows(imported, { status: "pending" }));
        const sum = {};
        for (const m of Object.values(mb)) for (const [c, v] of Object.entries(m.byCategory)) sum[c] = (sum[c] || 0) + v;
        for (const [c, v] of Object.entries(expected.pending_category_totals)) eq(sum[c] || 0, v, c);
      });
      await test("fixture: re-importing the same file inserts zero rows", () => {
        const plan = L.planImport(imported, example);
        eq(plan.counts.new, 0, "new");
        eq(plan.counts.unchanged, expected.expected_distinct_transactions, "unchanged");
        const again = L.applyImport(imported, example, plan).ledger;
        eq(again.rows.length, imported.rows.length);
      });
      await test("fixture: Sep and Dec flagged partial, Oct and Nov complete", () => {
        const p = L.partialMonths(imported, null);
        eq([...p].sort(), ["2026-09", "2026-12"]);
      });
      await test("fixture: budget feed = posted personal spending only", () => {
        const tx = L.toBudgetTransactions(imported, {});
        eq(Math.round(tx.reduce((s, t) => s + t.amount, 0) * 100), expected.overall.posted_personal_minor);
      });
      await test("fixture: daily running total ends at each month's posted total", () => {
        const rows = L.spendRows(imported, { status: "posted" });
        for (const m of ["2026-09", "2026-10", "2026-11"]) {
          const b = L.periodBounds(m, 1);
          const s = L.dailySeries(rows, b.start, b.end);
          eq(s.cumulative[s.cumulative.length - 1], expected.by_month[m].posted_net_expense_minor, m);
        }
        const q = L.periodBounds("2026-11", 3);
        eq([q.start, q.end], ["2026-09-01", "2026-11-30"]);
        const s3 = L.dailySeries(rows, q.start, q.end);
        eq(s3.dates.length, 91);
        eq(s3.cumulative[90], expected.overall.posted_net_expense_minor);
        eq(L.coverage(imported), { start: "2026-09-10", end: "2026-12-05" });
      });
      await test("fixture: a tampered amount is rejected", async () => {
        const bad = clone(example);
        bad.transactions[0].amount_minor += 1;
        const v = await L.validateExport(bad);
        ok(!v.ok && v.errors.some((e) => /fingerprint/.test(e)), "should reject with a fingerprint error");
      });
      await test("fixture: a wrong reconciliation total is rejected", async () => {
        const bad = clone(example);
        bad.reconciliation.overall.posted_purchase_minor += 1;
        const v = await L.validateExport(bad);
        ok(!v.ok, "should reject");
      });
      await test("fixture: unsupported schema version is rejected", async () => {
        const bad = clone(example);
        bad.schema_version = "2.0.0";
        ok(!(await L.validateExport(bad)).ok);
      });
      await test("fixture: user category override survives re-import; import proposal is kept separately", () => {
        const l = clone(imported);
        const target = l.rows.find((r) => r.category_id === "pubs_bars");
        target.override = { category_id: "restaurants_takeaway", reviewed: true };
        const changedExport = clone(example);
        const t = changedExport.transactions.find((x) => x.transaction_id === target.txnId);
        t.category_id = "cafes_bakeries"; // group/type stay food_drink/personal
        const plan = L.planImport(l, changedExport);
        const res = L.applyImport(l, changedExport, plan).ledger;
        const r = res.rows.find((x) => x.uid === target.uid);
        eq(L.effective(r).category_id, "restaurants_takeaway");
        eq(r.proposed && r.proposed.category_id, "cafes_bakeries");
      });
    } else {
      results.push({ name: "fixture tests skipped — put example_export.json and expected_results.json in private/", ok: true, skipped: true });
    }

    // ---------- Synthetic cases ----------
    const mk = async (o) => {
      const t = {
        account_id: "card_x", transaction_date: "2030-01-10", date_basis: "transaction_date", posting_date: null,
        raw_description: "TEST SHOP", merchant: "Test Shop", amount_minor: 1000, currency: "CAD", transaction_type: "purchase",
        status: "posted", category_id: "groceries", group_id: "food_drink", expense_type: "personal",
        classification_confidence: "high", review_required: false, notes: null, source_refs: [{ source_id: "s1", row: 1, page: null }],
        bank_transaction_id: null, occurrence: 1, ...o,
      };
      t.fingerprint = await L.fingerprint(t);
      t.transaction_id = `txn_${t.fingerprint}_${t.occurrence}`;
      return t;
    };
    const exportOf = (transactions) => {
      const months = [...new Set(transactions.map((t) => t.transaction_date.slice(0, 7)))].sort();
      const dates = transactions.map((t) => t.transaction_date).sort();
      return {
        schema_version: "1.0.0", taxonomy_version: "1.0.0", mapping_version: "1.0.0", export_id: "synthetic", base_currency: "CAD", export_mode: "incremental",
        period: { start: dates[0], end: dates[dates.length - 1] },
        accounts: [{ id: "card_x", label: "Test card", type: "credit_card", currency: "CAD" }],
        sources: [{ id: "s1", account_id: "card_x", kind: "other", label: "synthetic", first_date: dates[0], last_date: dates[dates.length - 1], coverage_notes: "" }],
        transactions,
        reconciliation: {
          overall: L.summarize(transactions),
          by_month: Object.fromEntries(months.map((m) => [m, L.summarize(transactions.filter((t) => t.transaction_date.startsWith(m)))])),
          by_source: { s1: L.summarize(transactions) },
          duplicate_rows_omitted: 0, coverage_notes: [],
        },
      };
    };

    await test("synthetic: two identical purchases (occurrence 1 & 2) are both kept", async () => {
      const a = await mk({ source_refs: [{ source_id: "s1", row: 1, page: null }] });
      const b = await mk({ occurrence: 2, source_refs: [{ source_id: "s1", row: 2, page: null }] });
      const ex = exportOf([a, b]);
      ok((await L.validateExport(ex)).ok, "valid");
      const l = L.applyImport(L.emptyLedger(), ex, L.planImport(L.emptyLedger(), ex)).ledger;
      eq(l.rows.length, 2);
      eq(L.planImport(l, ex).counts.new, 0, "re-import");
    });
    await test("synthetic: refund reduces net expense", async () => {
      const p = await mk({ amount_minor: 5000 });
      const r = await mk({ transaction_type: "refund", amount_minor: -1000, raw_description: "TEST SHOP REFUND", source_refs: [{ source_id: "s1", row: 2, page: null }] });
      const ex = exportOf([p, r]);
      ok((await L.validateExport(ex)).ok, "valid");
      const s = L.summarize(ex.transactions);
      eq([s.posted_purchase_minor, s.posted_refund_minor, s.posted_net_expense_minor], [5000, -1000, 4000]);
      const l = L.applyImport(L.emptyLedger(), ex, L.planImport(L.emptyLedger(), ex)).ledger;
      eq(L.monthBreakdown(L.spendRows(l))["2030-01"].total, 4000);
    });
    await test("synthetic: refund with positive amount is rejected", async () => {
      const r = await mk({ transaction_type: "refund", amount_minor: 1000 });
      ok(!(await L.validateExport(exportOf([r]))).ok);
    });
    await test("synthetic: uncategorised purchase stays in review until categorised", async () => {
      const t = await mk({ category_id: null, group_id: null, review_required: true, classification_confidence: "low" });
      const ex = exportOf([t]);
      ok((await L.validateExport(ex)).ok, "valid");
      const l = L.applyImport(L.emptyLedger(), ex, L.planImport(L.emptyLedger(), ex)).ledger;
      eq(L.effective(l.rows[0]).review_required, true);
      eq(L.monthBreakdown(L.spendRows(l))["2030-01"].byCategory[L.UNCAT], 1000);
      l.rows[0].override = { category_id: "groceries", reviewed: true };
      eq(L.effective(l.rows[0]).review_required, false);
      eq(L.effective(l.rows[0]).group_id, "food_drink");
    });
    await test("synthetic: pending → posted is linked, keeps app ID, history recorded", async () => {
      const pend = await mk({ status: "pending", amount_minor: 4500, raw_description: "SQ *PUB ONE TORONTO", merchant: "Pub One", category_id: "pubs_bars" });
      const ex1 = exportOf([pend]);
      const l1 = L.applyImport(L.emptyLedger(), ex1, L.planImport(L.emptyLedger(), ex1)).ledger;
      const uid = l1.rows[0].uid;
      const post = await mk({ transaction_date: "2030-01-11", amount_minor: 5400, raw_description: "SQ *PUB ONE TORONTO ON", merchant: "Pub One", category_id: "pubs_bars" });
      const ex2 = exportOf([post]);
      const plan = L.planImport(l1, ex2);
      eq(plan.counts.pendingLink, 1, "link suggested");
      const l2 = L.applyImport(l1, ex2, plan).ledger;
      eq(l2.rows.length, 1);
      eq(l2.rows[0].uid, uid);
      eq(l2.rows[0].status, "posted");
      eq(l2.rows[0].amount_minor, 5400);
      ok(l2.rows[0].linkedIds.includes(pend.transaction_id), "old id linked");
      ok(l2.rows[0].history.some((h) => h.field === "status"), "status change audited");
      eq(L.planImport(l2, ex1).items[0].kind, "unchanged", "old pending export now matches via linked id");
    });
    await test("synthetic: rejecting the suggested link imports the posted row as new", async () => {
      const pend = await mk({ status: "pending" });
      const ex1 = exportOf([pend]);
      const l1 = L.applyImport(L.emptyLedger(), ex1, L.planImport(L.emptyLedger(), ex1)).ledger;
      const ex2 = exportOf([await mk({ transaction_date: "2030-01-12" })]);
      const plan = L.planImport(l1, ex2);
      const l2 = L.applyImport(l1, ex2, plan, { unlink: new Set([plan.items[0].index]) }).ledger;
      eq(l2.rows.length, 2);
    });
    await test("synthetic: posted row is never downgraded to pending", async () => {
      const posted = await mk({});
      const ex1 = exportOf([posted]);
      const l1 = L.applyImport(L.emptyLedger(), ex1, L.planImport(L.emptyLedger(), ex1)).ledger;
      const asPending = { ...posted, status: "pending" }; // same fingerprint (status isn't hashed)
      const ex2 = exportOf([asPending]);
      const plan = L.planImport(l1, ex2);
      eq(plan.counts.downgradeRefused, 1);
      eq(L.applyImport(l1, ex2, plan).ledger.rows[0].status, "posted");
    });
    await test("synthetic: unknown transaction type blocks the import", async () => {
      const u = await mk({ transaction_type: "unknown", amount_minor: 700, category_id: null, group_id: null, expense_type: "not_applicable", classification_confidence: "not_applicable", review_required: true });
      const v = await L.validateExport(exportOf([u]));
      ok(!v.ok && v.unknownRows.length === 1);
    });
    await test("synthetic: category/group mismatch is rejected", async () => {
      ok(!(await L.validateExport(exportOf([await mk({ group_id: "shopping" })]))).ok);
    });
    await test("synthetic: fingerprint normalises case and whitespace", async () => {
      const a = await L.fingerprint({ account_id: "a", transaction_date: "2030-01-01", raw_description: "  café   Shop ", amount_minor: 1, currency: "CAD", transaction_type: "purchase" });
      const b = await L.fingerprint({ account_id: "a", transaction_date: "2030-01-01", raw_description: "CAFÉ SHOP", amount_minor: 1, currency: "CAD", transaction_type: "purchase" });
      eq(a, b);
    });
    await test("synthetic: period bounds handle year boundaries and leap years", () => {
      eq(L.periodBounds("2028-02", 1), { start: "2028-02-01", end: "2028-02-29" });
      eq(L.periodBounds("2027-01", 3), { start: "2026-11-01", end: "2027-01-31" });
      eq(L.addMonths("2026-12", 1), "2027-01");
      eq(L.addMonths("2026-01", -12), "2025-01");
    });
    await test("synthetic: category map suggestions use Budget category names", () => {
      const map = L.suggestCategoryMap([{ id: "g", name: "Groceries" }, { id: "d", name: "Dining out" }, { id: "b", name: "Beers/drinks out" }]);
      eq([map.groceries, map.restaurants_takeaway, map.cafes_bakeries, map.pubs_bars, map.professional_insurance], ["g", "d", "d", "b", null]);
    });

    return results;
  }
  root.runLedgerTests = runLedgerTests;
  if (typeof module !== "undefined" && module.exports) module.exports = runLedgerTests;
})(typeof window !== "undefined" ? window : globalThis);
