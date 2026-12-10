"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Plus, RefreshCw } from "@/components/icons";
import StatusBadge from "./status-badge";
import { financeHref, financePages } from "@/lib/finance-navigation";
import { financeDate, financeRange, type FinancePoint } from "@/lib/finance-overview";
import { financeApi, ledgerDate, percentChange, PERIODS, type Direction, type LedgerPeriod, type Summary } from "@/lib/finance-ledger";
import { paymentMethods, saleMoney } from "@/lib/studio-sales";
import { CashFlowChart, CategoryChart, IncomeSpendingChart } from "./finance-charts";
import { EntryDrawer, PeriodPicker, periodQuery } from "./finance-ledger";
import "./finance-overview.css";
import "./finance-ledger.css";
import { compactMoney } from "@/lib/money";

function Change({ now, before, good }: { now: number; before: number; good: "up" | "down" }) {
  const change = percentChange(now, before);
  if (change === null) return <small>No earlier figures to compare</small>;
  const better = good === "up" ? change >= 0 : change <= 0;
  return <small className={`ledger-change ${change === 0 ? "" : better ? "is-better" : "is-worse"}`}>{change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change)}% vs previous period</small>;
}

export default function FinanceDashboard({ canViewReports = true }: { canViewReports?: boolean }) {
  const [range, setRange] = useState<{ period: LedgerPeriod; from: string; to: string }>({ period: "month", from: "", to: "" });
  const [revision, setRevision] = useState(0), [drawer, setDrawer] = useState<Direction>();
  const [result, setResult] = useState<{ key: string; data?: Summary; error?: string }>();
  const query = periodQuery(range), key = JSON.stringify([query, revision]);
  const current = result?.key === key ? result : undefined, data = current?.data ?? result?.data, busy = !!query && !current;

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    financeApi<Summary>("summary", { query, signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setResult({ key, data: next }); }, error => { if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : "Financial records are unavailable." }); });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const label = PERIODS.find(item => item.id === range.period)!.label;
  const chartPeriod = data?.grain === "month" ? "year" : "month";
  const series: FinancePoint[] = data?.series.map(p => ({ date: p.date, received_minor: p.in_minor, spent_minor: p.out_minor, net_minor: p.net_minor, cumulative_minor: p.cumulative_minor })) ?? [];
  const empty = !!data && data.in_count === 0 && data.out_count === 0;
  const asCategories = (rows: Summary["income"]) => rows.map(row => ({ id: row.id, label: row.label, total_minor: row.total_minor, connected: true }));
  return <div className="finance-dashboard" aria-busy={busy}>
    <div className="eyebrow">FINANCES / OVERVIEW</div>
    <div className="page-heading finance-dashboard-heading"><div><h1>Money, in view.</h1><p>What came in, what went out, and what is due.</p></div>
      <div className="ledger-heading-actions"><button type="button" className="inventory-quiet-button" onClick={() => setDrawer("in")}><ArrowDownLeft size={16}/>Money in</button><button type="button" className="create-bill-button" onClick={() => setDrawer("out")}><Plus size={17}/>Record expense</button></div></div>
    <div className="finance-dashboard-toolbar">
      <div className="finance-period-context"><strong>{data ? financeRange(data.from, data.to) : label}</strong><span>Cash basis · GHS</span></div>
      <div className="finance-dashboard-controls"><PeriodPicker {...range} onChange={setRange}/><button type="button" className="inventory-quiet-button finance-refresh" aria-label="Refresh financial overview" disabled={busy} onClick={() => setRevision(value => value + 1)}><RefreshCw size={17}/></button></div>
    </div>
    {current?.error && <div className="finance-error" role="alert"><strong>We couldn’t load your finances.</strong><p>{current.error}</p><button className="inventory-quiet-button" type="button" onClick={() => setRevision(value => value + 1)}>Try again <RefreshCw size={16}/></button></div>}
    {!query && <p className="empty-state">Choose a start and end date.</p>}
    <section className="finance-totals ledger-kpis" aria-label="Totals for the selected period">
      <div className="panel finance-total"><span>Money in</span><strong>{data ? compactMoney(data.in_minor) : "—"}</strong>{data ? <Change now={data.in_minor} before={data.previous.in_minor} good="up"/> : <small>Sales and payments</small>}<span className="finance-total-rule is-in"/></div>
      <div className="panel finance-total"><span>Money out</span><strong>{data ? compactMoney(data.out_minor) : "—"}</strong>{data ? <Change now={data.out_minor} before={data.previous.out_minor} good="down"/> : <small>Pay, bills and expenses</small>}<span className="finance-total-rule is-out"/></div>
      <div className="panel finance-total"><span>Net</span><strong className={data && data.net_minor < 0 ? "is-negative" : ""}>{data ? compactMoney(data.net_minor) : "—"}</strong><small>{data ? `Previous period ${compactMoney(data.previous.net_minor)}` : "Money in less money out"}</small><span className="finance-total-rule is-net"/></div>
      <Link prefetch={false} href={financeHref("bills")} className="panel finance-total ledger-kpi-link"><span>Bills overdue</span><strong>{data ? compactMoney(data.bills_overdue.total_minor) : "—"}</strong><small>{data ? (data.bills_overdue.count ? `${data.bills_overdue.count} ${data.bills_overdue.count === 1 ? "bill" : "bills"} to pay` : "Nothing overdue") : "Recurring bills"}</small><span className="finance-total-rule is-danger"/></Link>
    </section>
    {busy && !data && <section className="panel finance-loading" role="status">Loading financial records…</section>}
    {data && <>
      <div className="finance-chart-grid-layout">
        <section className="panel finance-income-panel ledger-wide" aria-labelledby="finance-income-title"><div className="finance-panel-heading"><div><h2 id="finance-income-title">Money in and out</h2><p>{data.grain === "month" ? "By month" : "By day"} for the selected period</p></div></div><div className="finance-chart-legend"><span><i className="finance-key is-in"/>Money in <strong>{compactMoney(data.in_minor)}</strong></span><span><i className="finance-key is-out"/>Money out <strong>{compactMoney(data.out_minor)}</strong></span></div><IncomeSpendingChart key={key} series={series} period={chartPeriod} empty={empty}/></section>
        <section className="panel" aria-labelledby="finance-sources-title"><div className="finance-panel-heading"><div><h2 id="finance-sources-title">Where money comes from</h2><p>Money in by source</p></div></div><CategoryChart categories={asCategories(data.income)} total={data.in_minor} kind="income"/><div className="finance-panel-footer"><Link prefetch={false} className="text-link" href={financeHref("sales")}>View transactions <ArrowRight size={15}/></Link></div></section>
        <section className="panel" aria-labelledby="finance-expenses-title"><div className="finance-panel-heading"><div><h2 id="finance-expenses-title">Where money goes</h2><p>Money out by category</p></div></div><CategoryChart categories={asCategories(data.expenses)} total={data.out_minor} kind="expenses"/><div className="finance-panel-footer"><Link prefetch={false} className="text-link" href={financeHref("reports")}>Monthly report <ArrowRight size={15}/></Link></div></section>
        <section className="panel" aria-labelledby="finance-bills-title"><div className="finance-panel-heading"><div><h2 id="finance-bills-title">Bills due</h2><p>Overdue and due in the next two weeks</p></div></div>{data.bills_due.length ? <ul className="finance-activity ledger-bills-due">{data.bills_due.map(bill => <li key={bill.id}><Link prefetch={false} href={financeHref("bills")}><span className="finance-activity-description"><strong>{bill.name}</strong><small>{ledgerDate(bill.next_due_on)}</small></span><StatusBadge status={bill.overdue ? "Overdue" : "Due soon"} tone={bill.overdue ? "danger" : "warning"}/><strong className="finance-activity-amount is-out">{compactMoney(bill.amount_minor)}</strong></Link></li>)}</ul> : <p className="empty-state">No bills due in the next two weeks.</p>}<div className="finance-panel-footer"><Link prefetch={false} className="text-link" href={financeHref("bills")}>All bills <ArrowRight size={15}/></Link></div></section>
        <section className="panel" aria-labelledby="finance-recent-title"><div className="finance-panel-heading"><div><h2 id="finance-recent-title">Latest activity</h2><p>Most recent money in and out</p></div></div>{data.recent.length ? <ul className="finance-activity">{data.recent.map(row => <li key={row.id}><Link prefetch={false} href={financeHref("sales")}><span className={`finance-activity-icon ${row.direction === "out" ? "is-out" : ""}`}>{row.direction === "in" ? <ArrowDownLeft size={18}/> : <ArrowUpRight size={18}/>}</span><span className="finance-activity-description"><strong>{row.description}</strong><small>{row.category_label} · {financeDate(row.occurred_on)}</small></span><strong className={`finance-activity-amount ${row.direction === "out" ? "is-out" : ""}`}>{row.direction === "in" ? "+" : "−"}{compactMoney(row.amount_minor)}</strong></Link></li>)}</ul> : <p className="empty-state">Nothing recorded in this period.</p>}</section>
        <section className="panel finance-cash-panel ledger-wide" aria-labelledby="finance-cash-title">
          <div className="finance-panel-heading"><div><h2 id="finance-cash-title">Running total</h2><p>Net money in, added up across the period</p></div></div>
          <div className="finance-cash-body"><CashFlowChart key={key} series={series} period={chartPeriod} empty={empty}/><dl className="finance-cash-totals"><div><dt><i className="finance-key is-in"/>Money in</dt><dd>{compactMoney(data.in_minor)}</dd></div><div><dt><i className="finance-key is-out"/>Money out</dt><dd>{compactMoney(data.out_minor)}</dd></div><div className="finance-cash-net"><dt>Net</dt><dd>{compactMoney(data.net_minor)}</dd></div><p>Opening cash and bank balances are not included.</p></dl></div>
        </section>
      </div>
      {data.methods.some(method => method.total_minor > 0) && <section className="finance-payment-methods" aria-label="Money in by payment method"><span>Received through</span>{data.methods.filter(method => method.total_minor > 0).map(method => <div key={method.id}><span>{paymentMethods.find(item => item.id === method.id)?.label ?? "Other"}</span><strong>{compactMoney(method.total_minor)}</strong></div>)}</section>}
      <section className="finance-data-table" aria-labelledby="finance-data-title"><h2 id="finance-data-title" className="finance-data-title">Chart data</h2><div className="table-wrap"><table><caption className="sr-only">Money in and out for {label.toLowerCase()}</caption><thead><tr><th>{data.grain === "month" ? "Month" : "Date"}</th><th>Money in</th><th>Money out</th><th>Net</th><th>Running total</th></tr></thead><tbody>{data.series.map(point => <tr key={point.date}><th scope="row">{financeDate(point.date, data.grain === "month")}</th><td>{saleMoney(point.in_minor)}</td><td>{saleMoney(point.out_minor)}</td><td>{saleMoney(point.net_minor)}</td><td>{saleMoney(point.cumulative_minor)}</td></tr>)}</tbody></table></div></section>
      <p className="finance-coverage">Includes till sales, order payments, other income, tailor pay, paid bills and recorded expenses. Voided records are left out. Net is cash movement, not profit after tax.</p>
      <p className="finance-updated">Updated {new Intl.DateTimeFormat("en-GH", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Accra" }).format(new Date(data.updated_at))} · Accra</p>
    </>}
    <nav className="finance-workspace-links" aria-label="Finance workspaces">{financePages.filter(page => page.id !== "reports" || canViewReports).map(page => <Link prefetch={false} className="inventory-quiet-button" href={financeHref(page.id)} key={page.id}>{page.title}<ArrowRight size={15}/></Link>)}</nav>
    {drawer && <EntryDrawer direction={drawer} onClose={() => setDrawer(undefined)} onSaved={() => setRevision(value => value + 1)}/>}
  </div>;
}
