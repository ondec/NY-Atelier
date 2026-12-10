// Finance ledger client: types, labels and one fetch helper for /api/staff-finances.
export type Direction = "in" | "out";
export type LedgerRow = {
  id: string; source: "sale" | "salary" | "entry"; direction: Direction; category: string; category_label: string;
  description: string; counterparty: string | null; amount_minor: number; occurred_on: string; method: string;
  reference: string | null; order_reference: string | null; note: string | null; bill_id: string | null;
  recorded_by: string | null; created_at: string; voided: boolean; void_reason: string | null; version: number | null; editable: boolean;
};
export type CategoryTotal = { id: string; label: string; total_minor: number; count: number };
export type LedgerPeriod = "today" | "week" | "month" | "30days" | "quarter" | "year" | "custom";
export type Summary = {
  period: LedgerPeriod; from: string; to: string; grain: "day" | "month"; currency: "GHS";
  in_minor: number; out_minor: number; net_minor: number; in_count: number; out_count: number;
  previous: { from: string; to: string; in_minor: number; out_minor: number; net_minor: number };
  series: { date: string; in_minor: number; out_minor: number; net_minor: number; cumulative_minor: number }[];
  income: CategoryTotal[]; expenses: CategoryTotal[]; methods: { id: string; total_minor: number; count: number }[];
  recent: LedgerRow[]; bills_due: (Bill & { overdue: boolean })[]; bills_overdue: { count: number; total_minor: number }; updated_at: string;
};
export type Ledger = { period: LedgerPeriod; from: string; to: string; page: number; has_more: boolean; rows: LedgerRow[]; in_minor: number; out_minor: number; net_minor: number; count: number };
export type Bill = {
  id: string; name: string; category: string; category_label: string; payee: string | null; amount_minor: number;
  frequency: Frequency; next_due_on: string; active: boolean; note: string | null; version: number;
  status: "overdue" | "due-soon" | "upcoming" | "paused"; days_until_due: number; monthly_minor: number;
  last_paid: { occurred_on: string; amount_minor: number; method: string } | null;
};
export type Bills = { bills: Bill[]; monthly_minor: number; overdue: { count: number; total_minor: number }; due_soon: { count: number; total_minor: number } };
export type Report = {
  year: number; income: ReportLine[]; expenses: ReportLine[]; in_months: number[]; out_months: number[]; net_months: number[];
  in_minor: number; out_minor: number; net_minor: number;
};
export type ReportLine = { id: string; label: string; months: number[]; total_minor: number };
export type Frequency = "weekly" | "monthly" | "quarterly" | "yearly";

export const INCOME = [
  { id: "rtw", label: "Ready-to-Wear", auto: true },
  { id: "bespoke", label: "Atelier & bespoke", auto: false },
  { id: "other", label: "Other income", auto: false },
] as const;
export const EXPENSES = [
  { id: "payroll", label: "Tailor salaries", auto: true },
  { id: "rent", label: "Rent", auto: false },
  { id: "utilities", label: "Utilities", auto: false },
  { id: "materials", label: "Fabric & materials", auto: false },
  { id: "production", label: "Outsourced production", auto: false },
  { id: "staff", label: "Other staff costs", auto: false },
  { id: "marketing", label: "Marketing", auto: false },
  { id: "delivery", label: "Transport & delivery", auto: false },
  { id: "equipment", label: "Equipment & repairs", auto: false },
  { id: "fees", label: "Bank & payment fees", auto: false },
  { id: "taxes", label: "Taxes & licences", auto: false },
  { id: "other", label: "Other expenses", auto: false },
] as const;
export const FREQUENCIES: { id: Frequency; label: string }[] = [
  { id: "weekly", label: "Every week" }, { id: "monthly", label: "Every month" }, { id: "quarterly", label: "Every 3 months" }, { id: "yearly", label: "Every year" },
];
export const PERIODS: { id: LedgerPeriod; label: string }[] = [
  { id: "today", label: "Today" }, { id: "week", label: "This week" }, { id: "month", label: "This month" }, { id: "30days", label: "Last 30 days" },
  { id: "quarter", label: "This quarter" }, { id: "year", label: "This year" }, { id: "custom", label: "Custom dates" },
];
export const SOURCE_LABEL = { sale: "Till sale", salary: "Tailor pay", entry: "Recorded" } as const;

export const todayInAccra = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date());
export const ledgerDate = (value: string) => new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
export const monthName = (index: number) => new Intl.DateTimeFormat("en-GH", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, index, 15)));
export const percentChange = (now: number, before: number) => before === 0 ? null : Math.round((now - before) / Math.abs(before) * 100);

export class FinanceError extends Error { constructor(message: string, public status: number, public errors?: Record<string, string[]>) { super(message); } }
export async function financeApi<T>(path: string, options: { query?: Record<string, string | undefined>; method?: "GET" | "POST" | "PATCH"; body?: unknown; base?: string; signal?: AbortSignal } = {}): Promise<T> {
  const params = new URLSearchParams();
  if (!options.base) params.set("path", path);
  for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined && value !== "") params.set(key, value);
  const response = await fetch(`${options.base ?? "/api/staff-finances"}?${params}`, {
    method: options.method ?? "GET", cache: "no-store", signal: options.signal ?? AbortSignal.timeout(12000),
    headers: options.body === undefined ? undefined : { "Content-Type": "application/json", Accept: "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new FinanceError(response.status === 401 ? "Your session has expired. Sign in again." : payload.message ?? "Financial records are unavailable. Please try again.", response.status, payload.errors);
  return payload as T;
}

/** CSV with a header row; quotes every cell so commas and quotes in names stay safe. Leading =,+,-,@ are neutralised for spreadsheets. */
export function toCsv(rows: (string | number)[][]): string {
  return rows.map(row => row.map(cell => {
    let text = String(cell);
    if (typeof cell === "string" && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");
}
export function downloadCsv(name: string, rows: (string | number)[][]) {
  const url = URL.createObjectURL(new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
