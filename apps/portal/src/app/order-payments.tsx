"use client";

import { useEffect, useState } from "react";
import { Plus } from "@/components/icons";
import StatusBadge from "./status-badge";
import { EntryDrawer } from "./finance-ledger";
import { paymentMethods, saleMoney } from "@/lib/studio-sales";
import { FinanceError, financeApi, ledgerDate, type LedgerRow } from "@/lib/finance-ledger";

type Payments = { reference: string; payment_status: string | null; paid_minor: number; payments: LedgerRow[]; recordable: boolean };

/** Deposits and balances taken on a custom or alteration order. They count as Atelier & bespoke income. */
export default function OrderPayments({ reference, onChanged }: { reference: string; onChanged?: () => void }) {
  const [data, setData] = useState<Payments>(), [error, setError] = useState<string>(), [open, setOpen] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    financeApi<Payments>("", { base: "/api/staff-order-payments", query: { reference }, signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) { setData(next); setError(undefined); } }, failure => { if (!controller.signal.aborted) setError(failure instanceof FinanceError && failure.status === 403 ? "hidden" : failure instanceof Error ? failure.message : "Payments are unavailable."); });
    return () => controller.abort();
  }, [reference, revision]);
  if (error === "hidden") return null;
  if (error) return <section className="order-payments" aria-label="Payments"><h3>Payments</h3><p className="ledger-form-error">{error}</p></section>;
  if (!data || !data.recordable) return null;
  const live = data.payments.filter(p => !p.voided);
  return <section className="order-payments" aria-labelledby={`payments-${reference}`}>
    <div className="order-payments-heading"><div><h3 id={`payments-${reference}`}>Payments</h3><p>{live.length ? `${saleMoney(data.paid_minor)} received in ${live.length} ${live.length === 1 ? "payment" : "payments"}` : "No payments recorded yet"}</p></div>
      {data.payment_status && <StatusBadge status={data.payment_status}/>}
      <button type="button" className="inventory-quiet-button" onClick={() => setOpen(true)}><Plus size={16}/>Record payment</button></div>
    {data.payments.length > 0 && <ul className="order-payments-list">{data.payments.map(p => <li key={p.id} className={p.voided ? "is-void" : ""}><span>{ledgerDate(p.occurred_on)}<small>{paymentMethods.find(m => m.id === p.method)?.label ?? p.method}{p.reference ? ` · Ref ${p.reference}` : ""}{p.voided ? " · Voided" : ""}</small></span><strong>{saleMoney(p.amount_minor)}</strong></li>)}</ul>}
    {open && <EntryDrawer direction="in" orderReference={reference} onClose={() => setOpen(false)} onSaved={() => { setRevision(v => v + 1); onChanged?.(); }}/>}
  </section>;
}
