import { ArrowRight } from "@/components/icons";
import Link from "next/link";
import FinanceRegister from "./finance-register";
import FinanceDashboard from "./finance-overview";
import { BillsPage, ReportsPage, TransactionsPage } from "./finance-ledger";
import { type FinancePageId } from "@/lib/finance-navigation";

export { financePages, financeHref, financeNavigation, resolveFinancePage, type FinancePageId } from "@/lib/finance-navigation";

export function FinanceOverview({ canViewReports = true }: { canViewReports?: boolean }) {
  return <FinanceDashboard canViewReports={canViewReports}/>;
}

export default function FinanceWorkspace({ id, initialType }: { id: FinancePageId; initialType?: string }) {
  const receipts = id === "sales" && initialType === "receipts";
  return <>
    <div className="eyebrow">FINANCES / {id === "salaries" ? "PAYROLL" : id === "reports" ? "REPORTS" : "RECORDS"}</div>
    {id === "sales" && <nav className="ledger-tabs" aria-label="Transactions views"><Link prefetch={false} href="/?section=finances&finance=sales" aria-current={receipts ? undefined : "page"}>All transactions</Link><Link prefetch={false} href="/?section=finances&finance=receipts" aria-current={receipts ? "page" : undefined}>Till receipts</Link></nav>}
    {id === "sales" ? (receipts ? <FinanceRegister id="sales"/> : <TransactionsPage initialDirection={initialType === "refunds" ? "out" : "all"}/>) : id === "bills" ? <BillsPage/> : id === "reports" ? <ReportsPage/> : null}
    <Link prefetch={false} href="/?section=finances" className="text-link finance-back-link">Finance overview <ArrowRight size={16} /></Link>
  </>;
}
