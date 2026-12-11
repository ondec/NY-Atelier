"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Download, Plus, RefreshCw, Search, X } from "@/components/icons";
import StatusBadge from "./status-badge";
import { InventoryDrawer } from "./catalogue-editor";
import { compactMoney } from "@/lib/money";
import { amountToMinor, paymentMethods, saleMoney } from "@/lib/studio-sales";
import {
  EXPENSES, FREQUENCIES, INCOME, PERIODS, SOURCE_LABEL, FinanceError, downloadCsv, financeApi, ledgerDate, monthName, todayInAccra,
  type Bill, type Bills, type Direction, type Ledger, type LedgerPeriod, type LedgerRow, type Report,
} from "@/lib/finance-ledger";
import "./finance-ledger.css";

const methodLabel = (id: string) => paymentMethods.find(method => method.id === id)?.label ?? id;
const minorToInput = (minor: number) => (minor / 100).toFixed(2).replace(/\.00$/, "");
const requestId = () => crypto.randomUUID();

/** Period picker shared by the overview and transactions: preset periods plus a custom from–to range. */
export function PeriodPicker({ period, from, to, onChange }: { period: LedgerPeriod; from: string; to: string; onChange: (next: { period: LedgerPeriod; from: string; to: string }) => void }) {
  return <div className="ledger-period">
    <label className="finance-period-select"><CalendarDays size={17} aria-hidden="true"/><span className="sr-only">Period</span>
      <select value={period} onChange={event => onChange({ period: event.target.value as LedgerPeriod, from, to })}>{PERIODS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    {period === "custom" && <span className="ledger-custom-range">
      <label><span className="sr-only">From</span><input type="date" value={from} max={to || undefined} onChange={event => onChange({ period, from: event.target.value, to })}/></label>
      <span aria-hidden="true">–</span>
      <label><span className="sr-only">To</span><input type="date" value={to} min={from || undefined} max={todayInAccra()} onChange={event => onChange({ period, from, to: event.target.value })}/></label>
    </span>}
  </div>;
}
export const periodQuery = (p: { period: LedgerPeriod; from: string; to: string }) => p.period === "custom" ? (p.from && p.to ? { period: "custom", from: p.from, to: p.to } : null) : { period: p.period };

function FieldErrors({ error }: { error?: FinanceError | string }) {
  if (!error) return null;
  const text = typeof error === "string" ? error : error.errors ? Object.values(error.errors).flat()[0] ?? error.message : error.message;
  return <p className="ledger-form-error" role="alert">{text}</p>;
}

/** Record or edit one money-in or money-out entry. Order payments pass orderReference. */
export function EntryDrawer({ direction, row, orderReference, onClose, onSaved }: { direction: Direction; row?: LedgerRow; orderReference?: string; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState<FinanceError | string>(), [voiding, setVoiding] = useState(false);
  const [id] = useState(requestId);
  const categories = (direction === "in" ? INCOME : EXPENSES).filter(c => !c.auto);
  const editing = !!row, order = orderReference ?? row?.order_reference ?? undefined, fromBill = !!row?.bill_id;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget), value = (key: string) => String(data.get(key) ?? "").trim();
    const amount = amountToMinor(value("amount"));
    if (!amount) { setError("Enter an amount in cedis, like 250 or 250.50."); return; }
    const body: Record<string, unknown> = { category: order ? "bespoke" : value("category"), description: value("description") || (order ? `Payment for ${order}` : ""), counterparty: value("counterparty") || null, amount_minor: amount, occurred_on: value("occurred_on"), method: value("method"), reference: value("reference") || null, note: value("note") || null };
    setSaving(true); setError(undefined);
    try {
      if (editing) await financeApi("entries/" + row!.id.replace("entry-", ""), { method: "PATCH", body: { ...body, version: row!.version } });
      else if (orderReference) await financeApi("", { base: "/api/staff-order-payments", query: { reference: orderReference }, method: "POST", body: { ...body, request_id: id, payment_status: value("payment_status") || null } });
      else await financeApi("entries", { method: "POST", body: { ...body, request_id: id, direction } });
      onSaved(); onClose();
    } catch (failure) { setError(failure instanceof FinanceError ? failure : "Saving failed. Please try again."); }
    finally { setSaving(false); }
  }
  async function voidEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) { setError("Say why this record is being voided."); return; }
    setSaving(true); setError(undefined);
    try { await financeApi(`entries/${row!.id.replace("entry-", "")}/void`, { method: "POST", body: { version: row!.version, reason } }); onSaved(); onClose(); }
    catch (failure) { setError(failure instanceof FinanceError ? failure : "Voiding failed. Please try again."); }
    finally { setSaving(false); }
  }
  const title = editing ? "Edit record" : orderReference ? `Payment for ${orderReference}` : direction === "in" ? "Record money in" : "Record an expense";
  return <InventoryDrawer label={title} onClose={onClose}>
    <div className="ledger-drawer">
      <header><div className="eyebrow">{direction === "in" ? "MONEY IN" : "MONEY OUT"}</div><h2>{title}</h2><button type="button" className="inventory-quiet-button ledger-close" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
      {!voiding ? <form onSubmit={submit} className="ledger-form">
        {!order && <label>Category<select name="category" defaultValue={row?.category ?? categories[0].id} disabled={fromBill}>{categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>{fromBill && <input type="hidden" name="category" value={row!.category}/>}</label>}
        <label>What was it for?<input name="description" maxLength={150} required={!order} defaultValue={row?.description ?? ""} placeholder={order ? `Payment for ${order}` : direction === "in" ? "e.g. Fabric offcuts sold" : "e.g. Lining fabric, 20 yards"}/></label>
        <div className="ledger-form-row">
          <label>Amount (GHS)<input name="amount" inputMode="decimal" required defaultValue={row ? minorToInput(row.amount_minor) : ""} placeholder="0.00"/></label>
          <label>Date<input name="occurred_on" type="date" required max={todayInAccra()} defaultValue={row?.occurred_on ?? todayInAccra()}/></label>
        </div>
        <div className="ledger-form-row">
          <label>Paid by<select name="method" defaultValue={row?.method ?? (direction === "in" ? "mobile-money" : "cash")}>{paymentMethods.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
          <label>{direction === "in" ? "Received from" : "Paid to"} <small>Optional</small><input name="counterparty" maxLength={150} defaultValue={row?.counterparty ?? ""} placeholder={direction === "in" ? "Customer or company" : "Supplier or person"}/></label>
        </div>
        {orderReference && <label>Order payment status<select name="payment_status" defaultValue="Deposit paid"><option value="Deposit paid">Deposit paid, balance to come</option><option value="Paid">Paid in full</option><option value="">Leave as it is</option></select></label>}
        {orderReference && <p className="ledger-note">The customer is emailed a receipt if they have an email address on file.</p>}
        <label>Receipt or transaction number <small>Optional</small><input name="reference" maxLength={100} defaultValue={row?.reference ?? ""} placeholder="e.g. MoMo ID or invoice number"/></label>
        <label>Note <small>Optional</small><textarea name="note" maxLength={500} rows={2} defaultValue={row?.note ?? ""}/></label>
        <FieldErrors error={error}/>
        <div className="ledger-form-actions">
          {editing && <button type="button" className="ledger-void-link" onClick={() => { setVoiding(true); setError(undefined); }}>Void this record</button>}
          <button type="button" className="inventory-quiet-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="create-bill-button" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Save record"}</button>
        </div>
      </form> : <form onSubmit={voidEntry} className="ledger-form">
        <p>Voiding keeps the record for history but takes it out of every total{row?.bill_id ? ", and puts the bill back on its earlier due date" : ""}.</p>
        <div className="ledger-void-summary"><strong>{row!.description}</strong><span>{saleMoney(row!.amount_minor)} · {ledgerDate(row!.occurred_on)}</span></div>
        <label>Reason<input name="reason" maxLength={300} required placeholder="e.g. Entered twice"/></label>
        <FieldErrors error={error}/>
        <div className="ledger-form-actions"><button type="button" className="inventory-quiet-button" onClick={() => setVoiding(false)}>Back</button><button type="submit" className="create-bill-button is-danger" disabled={saving}>{saving ? "Voiding…" : "Void record"}</button></div>
      </form>}
    </div>
  </InventoryDrawer>;
}

function useLoad<T>(load: (signal: AbortSignal) => Promise<T> | null, deps: unknown[]) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>();
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([...deps, revision]);
  useEffect(() => {
    const controller = new AbortController(), promise = load(controller.signal);
    if (!promise) return;
    promise.then(data => { if (!controller.signal.aborted) setState({ key, data }); }, error => { if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : "Financial records are unavailable." }); });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : undefined;
  return { data: current?.data, error: current?.error, busy: !current, reload: () => setRevision(value => value + 1), stale: state?.data };
}

function Amount({ row }: { row: Pick<LedgerRow, "direction" | "amount_minor" | "voided"> }) {
  return <span className={`ledger-amount ${row.direction === "out" ? "is-out" : "is-in"} ${row.voided ? "is-void" : ""}`}>{row.direction === "in" ? "+" : "−"}{saleMoney(row.amount_minor)}</span>;
}

export function TransactionsPage({ initialDirection = "all" }: { initialDirection?: "all" | Direction }) {
  const [range, setRange] = useState<{ period: LedgerPeriod; from: string; to: string }>({ period: "month", from: "", to: "" });
  const [direction, setDirection] = useState<"all" | Direction>(initialDirection), [category, setCategory] = useState("all"), [method, setMethod] = useState("all");
  const [search, setSearch] = useState(""), [query, setQuery] = useState(""), [page, setPage] = useState(1), [showVoided, setShowVoided] = useState(false);
  const [drawer, setDrawer] = useState<{ direction: Direction; row?: LedgerRow }>();
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const filters = periodQuery(range);
  const params = filters ? { ...filters, direction, category: category === "all" ? undefined : category, method, q: query || undefined, page: String(page), voided: showVoided ? "1" : undefined } : null;
  const result = useLoad<Ledger>(signal => params ? financeApi<Ledger>("ledger", { query: params, signal }) : null, [params]);
  const data = result.data ?? result.stale;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const categoryOptions = [...(direction !== "out" ? INCOME.map(c => ({ value: `in:${c.id}`, label: `In · ${c.label}` })) : []), ...(direction !== "in" ? EXPENSES.map(c => ({ value: `out:${c.id}`, label: `Out · ${c.label}` })) : [])];
  async function exportCsv() {
    if (!params) return;
    const rows: (string | number)[][] = [["Date", "Direction", "Category", "Description", "Received from / paid to", "Method", "Reference", "Order", "Amount (GHS)", "Source", "Recorded by", "Voided"]];
    for (let p = 1; p <= 40; p++) {
      const chunk = await financeApi<Ledger>("ledger", { query: { ...params, page: String(p) } });
      for (const r of chunk.rows) rows.push([r.occurred_on, r.direction === "in" ? "In" : "Out", r.category_label, r.description, r.counterparty ?? "", methodLabel(r.method), r.reference ?? "", r.order_reference ?? "", (r.direction === "in" ? 1 : -1) * r.amount_minor / 100, SOURCE_LABEL[r.source], r.recorded_by ?? "", r.voided ? `Yes: ${r.void_reason ?? ""}` : ""]);
      if (!chunk.has_more) break;
    }
    downloadCsv(`ny-atelier-transactions-${data?.from ?? ""}-to-${data?.to ?? ""}.csv`, rows);
  }
  return <>
    <div className="page-heading"><div><h1>Transactions.</h1><p>Every cedi in and out: till sales, order payments, tailor pay, bills and expenses.</p></div>
      <div className="ledger-heading-actions"><button type="button" className="inventory-quiet-button" onClick={() => setDrawer({ direction: "in" })}><ArrowDownLeft size={16}/>Money in</button><button type="button" className="create-bill-button" onClick={() => setDrawer({ direction: "out" })}><Plus size={17}/>Record expense</button></div></div>
    <section className="ledger-totals" aria-label="Totals for these filters">
      <div className="panel finance-total"><span>Money in</span><strong>{data ? compactMoney(data.in_minor) : "—"}</strong><span className="finance-total-rule is-in"/></div>
      <div className="panel finance-total"><span>Money out</span><strong>{data ? compactMoney(data.out_minor) : "—"}</strong><span className="finance-total-rule is-out"/></div>
      <div className="panel finance-total"><span>Net</span><strong>{data ? compactMoney(data.net_minor) : "—"}</strong><span className="finance-total-rule is-net"/></div>
    </section>
    <section className="panel ledger-panel">
      <div className="ledger-toolbar">
        <PeriodPicker {...range} onChange={next => reset(() => setRange(next))}/>
        <div className="ledger-segment" role="group" aria-label="Direction">{([["all", "All"], ["in", "Money in"], ["out", "Money out"]] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={direction === id} onClick={() => reset(() => { setDirection(id); setCategory("all"); })}>{label}</button>)}</div>
        <select aria-label="Category" value={category} onChange={event => reset(() => setCategory(event.target.value))}><option value="all">All categories</option>{categoryOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <select aria-label="Payment method" value={method} onChange={event => reset(() => setMethod(event.target.value))}><option value="all">All methods</option>{paymentMethods.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <label className="inventory-search ledger-search"><Search size={17} aria-hidden="true"/><span className="sr-only">Search transactions</span><input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Description, name or reference"/></label>
      </div>
      <div className="ledger-subbar"><span>{data ? `${data.count} ${data.count === 1 ? "record" : "records"} · ${ledgerDate(data.from)} – ${ledgerDate(data.to)}` : "Loading…"}</span>
        <label className="ledger-check"><input type="checkbox" checked={showVoided} onChange={event => reset(() => setShowVoided(event.target.checked))}/> Show voided</label>
        <button type="button" className="inventory-quiet-button" onClick={() => void exportCsv()} disabled={!data?.count}><Download size={16}/>Export CSV</button>
        <button type="button" className="inventory-quiet-button" aria-label="Refresh" onClick={result.reload}><RefreshCw size={16}/></button></div>
      {result.error && <p className="finance-error" role="alert">{result.error}</p>}
      {range.period === "custom" && !filters && <p className="empty-state">Choose a start and end date.</p>}
      {data && (data.rows.length ? <div className="table-wrap" aria-busy={result.busy}><table className="order-table ledger-table">
        <thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Method</th><th className="is-number">Amount</th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.id} className={row.voided ? "is-void" : ""}>
          <td className="ledger-date">{ledgerDate(row.occurred_on)}</td>
          <td><div className="ledger-description">{row.editable ? <button type="button" onClick={() => setDrawer({ direction: row.direction, row })}>{row.description}</button> : <strong>{row.description}</strong>}
            <small>{[row.counterparty, row.order_reference && row.source === "entry" ? row.order_reference : null, row.reference && row.reference !== row.order_reference ? `Ref ${row.reference}` : null, SOURCE_LABEL[row.source]].filter(Boolean).join(" · ")}{row.voided ? ` · Voided: ${row.void_reason ?? ""}` : ""}</small></div></td>
          <td><span className={`service-pill ledger-pill is-${row.direction}`}>{row.category_label}</span></td>
          <td>{methodLabel(row.method)}</td>
          <td className="is-number"><Amount row={row}/></td>
        </tr>)}</tbody></table></div> : <p className="empty-state">No transactions match these filters.</p>)}
      {data && (page > 1 || data.has_more) && <div className="ledger-pages"><button type="button" className="inventory-quiet-button" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16}/>Newer</button><span>Page {page}</span><button type="button" className="inventory-quiet-button" disabled={!data.has_more} onClick={() => setPage(page + 1)}>Older<ChevronRight size={16}/></button></div>}
      <p className="ledger-note">Till sales and tailor pay come from NY Studio and Salary approvals; open those to change them. Recorded entries can be edited or voided here.</p>
    </section>
    {drawer && <EntryDrawer direction={drawer.direction} row={drawer.row} onClose={() => setDrawer(undefined)} onSaved={result.reload}/>}
  </>;
}

const billTone = (status: Bill["status"]) => status === "overdue" ? "danger" : status === "due-soon" ? "warning" : status === "paused" ? "neutral" : "info";
const billStatus = (bill: Bill) => bill.status === "paused" ? "Paused" : bill.status === "overdue" ? `Overdue ${-bill.days_until_due} ${bill.days_until_due === -1 ? "day" : "days"}` : bill.days_until_due === 0 ? "Due today" : bill.status === "due-soon" ? `Due in ${bill.days_until_due} ${bill.days_until_due === 1 ? "day" : "days"}` : "Upcoming";
const LOCAL_BILLS = "ny-atelier-recurring-bills-draft-v1";

function BillDrawer({ bill, onClose, onSaved }: { bill?: Bill; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState<FinanceError | string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget), value = (key: string) => String(data.get(key) ?? "").trim(), amount = amountToMinor(value("amount"));
    if (!amount) { setError("Enter the usual amount in cedis, like 950 or 950.50."); return; }
    const body = { name: value("name"), category: value("category"), payee: value("payee") || null, amount_minor: amount, frequency: value("frequency"), next_due_on: value("next_due_on"), note: value("note") || null };
    setSaving(true); setError(undefined);
    try { await (bill ? financeApi("bills/" + bill.id, { method: "PATCH", body: { ...body, version: bill.version } }) : financeApi("bills", { method: "POST", body })); onSaved(); onClose(); }
    catch (failure) { setError(failure instanceof FinanceError ? failure : "Saving failed. Please try again."); }
    finally { setSaving(false); }
  }
  return <InventoryDrawer label={bill ? "Edit bill" : "Add a recurring bill"} onClose={onClose}><div className="ledger-drawer">
    <header><div className="eyebrow">RECURRING BILL</div><h2>{bill ? "Edit bill" : "Add a recurring bill"}</h2><button type="button" className="inventory-quiet-button ledger-close" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
    <form className="ledger-form" onSubmit={submit}>
      <label>Bill name<input name="name" required maxLength={120} defaultValue={bill?.name} placeholder="e.g. Studio rent, Osu"/></label>
      <div className="ledger-form-row"><label>Category<select name="category" defaultValue={bill?.category ?? "rent"}>{EXPENSES.filter(c => !c.auto).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <label>Paid to <small>Optional</small><input name="payee" maxLength={150} defaultValue={bill?.payee ?? ""} placeholder="Landlord, ECG, MTN…"/></label></div>
      <div className="ledger-form-row"><label>Usual amount (GHS)<input name="amount" inputMode="decimal" required defaultValue={bill ? minorToInput(bill.amount_minor) : ""} placeholder="0.00"/></label>
        <label>How often<select name="frequency" defaultValue={bill?.frequency ?? "monthly"}>{FREQUENCIES.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label></div>
      <label>Next due date<input name="next_due_on" type="date" required defaultValue={bill?.next_due_on ?? todayInAccra()}/></label>
      <label>Note <small>Optional</small><textarea name="note" rows={2} maxLength={500} defaultValue={bill?.note ?? ""} placeholder="Account number for the bill, meter number…"/></label>
      <p className="ledger-note">A bill is a reminder. Its cost counts in your spending when you mark it paid.</p>
      <FieldErrors error={error}/>
      <div className="ledger-form-actions"><button type="button" className="inventory-quiet-button" onClick={onClose}>Cancel</button><button className="create-bill-button" type="submit" disabled={saving}>{saving ? "Saving…" : bill ? "Save bill" : "Add bill"}</button></div>
    </form></div></InventoryDrawer>;
}

function PayDrawer({ bill, onClose, onSaved }: { bill: Bill; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState<FinanceError | string>(), [id] = useState(requestId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget), value = (key: string) => String(data.get(key) ?? "").trim(), amount = amountToMinor(value("amount"));
    if (!amount) { setError("Enter the amount paid in cedis."); return; }
    setSaving(true); setError(undefined);
    try { await financeApi(`bills/${bill.id}/pay`, { method: "POST", body: { request_id: id, version: bill.version, amount_minor: amount, occurred_on: value("occurred_on"), method: value("method"), reference: value("reference") || null, note: value("note") || null } }); onSaved(); onClose(); }
    catch (failure) { setError(failure instanceof FinanceError ? failure : "Saving failed. Please try again."); }
    finally { setSaving(false); }
  }
  return <InventoryDrawer label={`Mark ${bill.name} paid`} onClose={onClose}><div className="ledger-drawer">
    <header><div className="eyebrow">PAY BILL</div><h2>{bill.name}</h2><button type="button" className="inventory-quiet-button ledger-close" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
    <p className="ledger-note">For the bill due {ledgerDate(bill.next_due_on)}. After saving, the next due date moves on by {({ weekly: "a week", monthly: "a month", quarterly: "three months", yearly: "a year" } as const)[bill.frequency]}.</p>
    <form className="ledger-form" onSubmit={submit}>
      <div className="ledger-form-row"><label>Amount paid (GHS)<input name="amount" inputMode="decimal" required defaultValue={minorToInput(bill.amount_minor)}/></label>
        <label>Paid on<input name="occurred_on" type="date" required max={todayInAccra()} defaultValue={todayInAccra()}/></label></div>
      <div className="ledger-form-row"><label>Paid by<select name="method" defaultValue="mobile-money">{paymentMethods.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
        <label>Receipt or transaction number <small>Optional</small><input name="reference" maxLength={100}/></label></div>
      <label>Note <small>Optional</small><textarea name="note" rows={2} maxLength={500}/></label>
      <FieldErrors error={error}/>
      <div className="ledger-form-actions"><button type="button" className="inventory-quiet-button" onClick={onClose}>Cancel</button><button className="create-bill-button" type="submit" disabled={saving}>{saving ? "Saving…" : "Mark paid"}</button></div>
    </form></div></InventoryDrawer>;
}

/** Bills saved by the old browser-only form. Offer to move them into the shared register once. */
function LocalBillsNotice({ onMoved }: { onMoved: () => void }) {
  const [items, setItems] = useState<{ name: string; category: string; amount: number; nextDue: string }[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  useEffect(() => { try { const stored = JSON.parse(localStorage.getItem(LOCAL_BILLS) ?? "[]"); if (Array.isArray(stored)) queueMicrotask(() => setItems(stored)); } catch { /* ignore */ } }, []);
  const unique = useMemo(() => { const latest = new Map<string, typeof items[number]>(); for (const bill of items) { const prev = latest.get(bill.name); if (!prev || bill.nextDue > prev.nextDue) latest.set(bill.name, bill); } return [...latest.values()]; }, [items]);
  if (!unique.length) return null;
  const category = (value: string) => value === "Rent" ? "rent" : value === "Utilities" ? "utilities" : "other";
  async function move() {
    setBusy(true); setError(undefined);
    try {
      for (const bill of unique) await financeApi("bills", { method: "POST", body: { name: bill.name.slice(0, 120), category: category(bill.category), amount_minor: Math.round(Number(bill.amount) * 100), frequency: "monthly", next_due_on: bill.nextDue } });
      localStorage.removeItem(LOCAL_BILLS); setItems([]); onMoved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Moving the bills failed."); }
    finally { setBusy(false); }
  }
  return <div className="ledger-local-notice" role="status"><div><strong>{unique.length} {unique.length === 1 ? "bill is" : "bills are"} saved only in this browser.</strong><p>Move {unique.length === 1 ? "it" : "them"} into the shared register so everyone with finance access sees {unique.length === 1 ? "it" : "them"}. Each one is added as a monthly bill; past payments aren’t copied.</p>{error && <p className="ledger-form-error">{error}</p>}</div>
    <div className="ledger-local-actions"><button type="button" className="inventory-quiet-button" onClick={() => { localStorage.removeItem(LOCAL_BILLS); setItems([]); }}>Discard</button><button type="button" className="create-bill-button" disabled={busy} onClick={() => void move()}>{busy ? "Moving…" : "Move to register"}</button></div></div>;
}

export function BillsPage() {
  const [view, setView] = useState<"active" | "paused" | "all">("active"), [search, setSearch] = useState("");
  const [drawer, setDrawer] = useState<{ kind: "bill"; bill?: Bill } | { kind: "pay"; bill: Bill } | { kind: "expense" }>();
  const result = useLoad<Bills>(signal => financeApi<Bills>("bills", { signal }), []);
  const data = result.data ?? result.stale;
  const visible = (data?.bills ?? []).filter(b => (view === "all" || (view === "paused" ? !b.active : b.active)) && [b.name, b.payee ?? "", b.category_label].some(v => v.toLowerCase().includes(search.trim().toLowerCase())));
  async function toggle(bill: Bill) { try { await financeApi("bills/" + bill.id, { method: "PATCH", body: { version: bill.version, active: !bill.active } }); result.reload(); } catch { result.reload(); } }
  return <>
    <div className="page-heading"><div><h1>Bills & expenses.</h1><p>Recurring bills with their due dates, and one-off spending. Everything paid lands in Transactions.</p></div>
      <div className="ledger-heading-actions"><button type="button" className="inventory-quiet-button" onClick={() => setDrawer({ kind: "expense" })}><ArrowUpRight size={16}/>One-off expense</button><button type="button" className="create-bill-button" onClick={() => setDrawer({ kind: "bill" })}><Plus size={17}/>Add recurring bill</button></div></div>
    <LocalBillsNotice onMoved={result.reload}/>
    <section className="ledger-totals" aria-label="Bill totals">
      <div className="panel finance-total"><span>Bills each month</span><strong>{data ? compactMoney(data.monthly_minor) : "—"}</strong><small>Active bills, as a monthly average</small><span className="finance-total-rule is-out"/></div>
      <div className="panel finance-total"><span>Overdue</span><strong>{data ? compactMoney(data.overdue.total_minor) : "—"}</strong><small>{data ? `${data.overdue.count} ${data.overdue.count === 1 ? "bill" : "bills"}` : ""}</small><span className="finance-total-rule is-danger"/></div>
      <div className="panel finance-total"><span>Due in the next 7 days</span><strong>{data ? compactMoney(data.due_soon.total_minor) : "—"}</strong><small>{data ? `${data.due_soon.count} ${data.due_soon.count === 1 ? "bill" : "bills"}` : ""}</small><span className="finance-total-rule is-net"/></div>
    </section>
    <section className="panel ledger-panel">
      <div className="ledger-toolbar">
        <div className="ledger-segment" role="group" aria-label="Show">{([["active", "Active"], ["paused", "Paused"], ["all", "All"]] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</div>
        <label className="inventory-search ledger-search"><Search size={17} aria-hidden="true"/><span className="sr-only">Search bills</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Bill, payee or category"/></label>
        <button type="button" className="inventory-quiet-button" aria-label="Refresh" onClick={result.reload}><RefreshCw size={16}/></button>
      </div>
      {result.error && <p className="finance-error" role="alert">{result.error}</p>}
      {data && (visible.length ? <div className="table-wrap"><table className="order-table ledger-table bill-ledger-table">
        <thead><tr><th>Bill</th><th>Category</th><th>How often</th><th>Next due</th><th>Last paid</th><th className="is-number">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{visible.map(bill => <tr key={bill.id} className={bill.active ? "" : "is-paused"}>
          <td><div className="ledger-description"><button type="button" onClick={() => setDrawer({ kind: "bill", bill })}>{bill.name}</button><small>{bill.payee ?? ""}</small></div></td>
          <td><span className="service-pill ledger-pill is-out">{bill.category_label}</span></td>
          <td>{FREQUENCIES.find(f => f.id === bill.frequency)?.label}</td>
          <td><div className="bill-due-cell">{ledgerDate(bill.next_due_on)}<StatusBadge status={billStatus(bill)} tone={billTone(bill.status)}/></div></td>
          <td>{bill.last_paid ? <span className="ledger-last-paid">{ledgerDate(bill.last_paid.occurred_on)}<small>{saleMoney(bill.last_paid.amount_minor)} · {methodLabel(bill.last_paid.method)}</small></span> : <span className="ledger-muted">Not yet</span>}</td>
          <td className="is-number">{saleMoney(bill.amount_minor)}</td>
          <td className="ledger-row-actions">{bill.active ? <button type="button" className="inventory-quiet-button" onClick={() => setDrawer({ kind: "pay", bill })}>Mark paid</button> : null}<button type="button" className="ledger-text-button" onClick={() => void toggle(bill)}>{bill.active ? "Pause" : "Resume"}</button></td>
        </tr>)}</tbody></table></div> : <p className="empty-state">{data.bills.length ? "No bills match." : "No recurring bills yet. Add rent, utilities, internet and other repeating costs to see what is due."}</p>)}
    </section>
    {drawer?.kind === "bill" && <BillDrawer bill={drawer.bill} onClose={() => setDrawer(undefined)} onSaved={result.reload}/>}
    {drawer?.kind === "pay" && <PayDrawer bill={drawer.bill} onClose={() => setDrawer(undefined)} onSaved={result.reload}/>}
    {drawer?.kind === "expense" && <EntryDrawer direction="out" onClose={() => setDrawer(undefined)} onSaved={result.reload}/>}
  </>;
}

function ReportRow({ line, kind, bold = false }: { line: { label: string; months: number[]; total_minor: number }; kind?: "in" | "out" | "net"; bold?: boolean }) {
  const cell = (value: number) => value === 0 ? <span className="ledger-muted">–</span> : compactMoney(value);
  return <tr className={bold ? "is-total" : ""}><th scope="row">{line.label}</th>{line.months.map((value, i) => <td key={i} className={kind === "net" && value < 0 ? "is-negative" : ""}>{cell(value)}</td>)}<td className={`is-sum ${kind === "net" && line.total_minor < 0 ? "is-negative" : ""}`}>{cell(line.total_minor)}</td></tr>;
}

export function ReportsPage() {
  const thisYear = Number(todayInAccra().slice(0, 4)), [year, setYear] = useState(thisYear);
  const result = useLoad<Report>(signal => financeApi<Report>("report", { query: { year: String(year) }, signal }), [year]);
  const data = result.data;
  const max = data ? Math.max(1, ...data.in_months, ...data.out_months) : 1;
  const visibleMonths = year === thisYear ? Number(todayInAccra().slice(5, 7)) : 12;
  function exportCsv() {
    if (!data) return;
    const header = ["Category", ...Array.from({ length: 12 }, (_, i) => monthName(i)), "Total"];
    const line = (label: string, months: number[], total: number) => [label, ...months.map(v => v / 100), total / 100];
    downloadCsv(`ny-atelier-report-${data.year}.csv`, [header, ["Money in"], ...data.income.map(l => line(l.label, l.months, l.total_minor)), line("Total money in", data.in_months, data.in_minor), ["Money out"], ...data.expenses.map(l => line(l.label, l.months, l.total_minor)), line("Total money out", data.out_months, data.out_minor), line("Net", data.net_months, data.net_minor)]);
  }
  return <>
    <div className="page-heading"><div><h1>Reports.</h1><p>Money in and out by month and category, for the whole year.</p></div>
      <div className="ledger-heading-actions"><div className="ledger-year"><button type="button" className="inventory-quiet-button" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft size={16}/></button><strong>{year}</strong><button type="button" className="inventory-quiet-button" aria-label="Next year" disabled={year >= thisYear} onClick={() => setYear(year + 1)}><ChevronRight size={16}/></button></div>
        <button type="button" className="inventory-quiet-button" disabled={!data} onClick={exportCsv}><Download size={16}/>Export CSV</button></div></div>
    {result.error && <p className="finance-error" role="alert">{result.error}</p>}
    {result.busy && <section className="panel finance-loading" role="status">Loading the {year} report…</section>}
    {data && <>
      <section className="ledger-totals" aria-label={`${year} totals`}>
        <div className="panel finance-total"><span>Money in, {year}</span><strong>{compactMoney(data.in_minor)}</strong><span className="finance-total-rule is-in"/></div>
        <div className="panel finance-total"><span>Money out, {year}</span><strong>{compactMoney(data.out_minor)}</strong><span className="finance-total-rule is-out"/></div>
        <div className="panel finance-total"><span>Net, {year}</span><strong>{compactMoney(data.net_minor)}</strong><small>{data.in_minor ? `${Math.round(data.net_minor / data.in_minor * 100)}% of money in kept` : "No money in yet"}</small><span className="finance-total-rule is-net"/></div>
      </section>
      <section className="panel ledger-panel">
        <div className="finance-panel-heading"><div><h2>Month by month</h2><p>Money in and out for each month of {year}</p></div><div className="finance-chart-legend"><span><i className="finance-key is-in"/>Money in</span><span><i className="finance-key is-out"/>Money out</span></div></div>
        <div className="report-bars" role="img" aria-label={`Monthly money in and out for ${year}`}>{Array.from({ length: 12 }, (_, i) => <div key={i} className={`report-month ${i >= visibleMonths ? "is-future" : ""}`} title={`${monthName(i)}: in ${saleMoney(data.in_months[i])}, out ${saleMoney(data.out_months[i])}, net ${saleMoney(data.net_months[i])}`}>
          <div className="report-pair"><span className="is-in" style={{ height: `${data.in_months[i] / max * 100}%` }}/><span className="is-out" style={{ height: `${data.out_months[i] / max * 100}%` }}/></div>
          <small>{monthName(i)}</small><strong className={data.net_months[i] < 0 ? "is-negative" : ""}>{data.in_months[i] || data.out_months[i] ? compactMoney(data.net_months[i]) : ""}</strong></div>)}</div>
      </section>
      <section className="panel ledger-panel">
        <div className="finance-panel-heading"><div><h2>Income and spending by category</h2><p>Voided records are left out</p></div></div>
        <div className="table-wrap report-grid-wrap"><table className="report-grid">
          <thead><tr><th scope="col">Category</th>{Array.from({ length: 12 }, (_, i) => <th scope="col" key={i}>{monthName(i)}</th>)}<th scope="col">Total</th></tr></thead>
          <tbody><tr className="is-group"><th colSpan={14}>Money in</th></tr>{data.income.map(line => <ReportRow key={"in" + line.id} line={line}/>)}<ReportRow line={{ label: "Total money in", months: data.in_months, total_minor: data.in_minor }} bold/>
            <tr className="is-group"><th colSpan={14}>Money out</th></tr>{data.expenses.map(line => <ReportRow key={"out" + line.id} line={line}/>)}<ReportRow line={{ label: "Total money out", months: data.out_months, total_minor: data.out_minor }} bold/>
            <ReportRow line={{ label: "Net", months: data.net_months, total_minor: data.net_minor }} kind="net" bold/></tbody>
        </table></div>
        <p className="ledger-note">Cash basis: money counts in the month it was received or paid. Opening bank balances are not included, so net is movement, not profit after tax.</p>
      </section>
    </>}
  </>;
}
