export const financePages = [
  { id: "sales", title: "Transactions", intro: "Every cedi in and out: till sales, order payments, tailor pay, bills and expenses." },
  { id: "bills", title: "Bills & expenses", intro: "Recurring bills with their due dates, and one-off spending." },
  { id: "reports", title: "Reports", intro: "Money in and out by month and category." },
  { id: "salaries", title: "Salary approvals", intro: "Weekly tailor earnings, manager approvals and payment records." },
] as const;
export type FinancePageId = (typeof financePages)[number]["id"];
export const financeNavigation = [
  { label: "Records", pages: ["sales", "bills"] },
  { label: "Reports", pages: ["reports"] },
  { label: "Payroll", pages: ["salaries"] },
] as const;
export const financeHref = (id: FinancePageId) => `/?section=finances&finance=${id}`;

export function resolveFinancePage(finance: string | string[] | undefined, bill: string | string[] | undefined): { id?: FinancePageId; type?: string } {
  if (bill === "recurring" || finance === "recurring") return { id: "bills", type: "recurring" };
  if (finance === "expenses") return { id: "bills", type: "expenses" };
  if (finance === "debts") return { id: "bills", type: "debts" };
  if (finance === "refunds") return { id: "sales", type: "refunds" };
  if (finance === "receipts") return { id: "sales", type: "receipts" };
  return { id: financePages.find(page => page.id === finance)?.id };
}
