// Source: apps/api/app/StaffAccess.php::PERMISSIONS. Keep values and order identical.
export const PERMISSIONS = {
        // Owner and general manager: everything, including Team, finances, payroll and NY Production.
        'owner': ['office', 'studio', 'sales', 'customers', 'consultations', 'orders.read', 'orders.manage', 'alterations.create', 'catalogue.manage', 'finances', 'team', 'production', 'production.manage', 'deliveries'],
        'manager': ['office', 'studio', 'sales', 'customers', 'consultations', 'orders.read', 'orders.manage', 'alterations.create', 'catalogue.manage', 'finances', 'team', 'production', 'production.manage', 'deliveries'],
        // Operations manager: everything except finances and payroll.
        'operations': ['office', 'studio', 'sales', 'customers', 'consultations', 'orders.read', 'orders.manage', 'alterations.create', 'catalogue.manage', 'team', 'production', 'production.manage', 'deliveries'],
        // Receptionist (front desk): NY Studio only — sales, customers, consultations, orders and alterations.
        'receptionist': ['studio', 'sales', 'customers', 'consultations', 'orders.read', 'alterations.create'],
        // Customer records only: names, contact details, measurements and fitting history in NY Studio.
        'records': ['studio', 'customers'],
        // Production manager: every custom and alteration order with its fitting and inspiration; moves orders
        // through their stages and assigns tailors. No prices, payments, sales or customer records.
        'production': ['production', 'production.manage'],
        // Tailor: only the orders assigned to them, read-only.
        'tailor': ['production'],
        // Catalogue manager: Ready-to-Wear products, stock, collections and size charts in NY Office. No sales,
        // orders, customers, finances, payroll, Team or production.
        'catalogue': ['office', 'catalogue.manage'],
        // Delivery courier: only the deliveries assigned to them; marks each one delivered.
        'courier': ['deliveries'],
} as const;

export type StaffRole = keyof typeof PERMISSIONS;
export type Permission = (typeof PERMISSIONS)[StaffRole][number];

export function permissionsFor(role: string | null): readonly Permission[] {
  return role && Object.hasOwn(PERMISSIONS, role) ? PERMISSIONS[role as StaffRole] : [];
}
