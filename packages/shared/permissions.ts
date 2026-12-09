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

// StaffAccess::INVITABLE_ROLES and ROLE_LABELS. Owner is a team role too, but only an owner can give it (see canAssign).
export const INVITABLE_ROLES = ['manager', 'operations', 'receptionist', 'records', 'production', 'tailor', 'courier', 'catalogue'] as const;
export const TEAM_ROLES = ['owner', ...INVITABLE_ROLES] as const;
export const isTeamRole = (role: string | null): role is typeof TEAM_ROLES[number] => TEAM_ROLES.includes(role as typeof TEAM_ROLES[number]);
export const ROLE_LABELS: Record<StaffRole,string> = {owner:'Owner',manager:'General manager',operations:'Operations manager',receptionist:'Receptionist',records:'Customer records',production:'Production manager',tailor:'Tailor',courier:'Delivery courier',catalogue:'Catalogue manager'};
/** Whether actorRole may give this role, or manage an account that has it. Only owners can make or manage owners. */
export function canAssign(actorRole:string|null,role:string|null):boolean {
  if (role === 'owner') return actorRole === 'owner';
  return INVITABLE_ROLES.includes(role as typeof INVITABLE_ROLES[number]) && permissionsFor(role).every(p=>permissionsFor(actorRole).includes(p));
}
export function homeHref(role:string|null):string {
  const p=permissionsFor(role);
  if(p.includes('catalogue.manage')&&!p.includes('orders.read'))return '/ready-to-wear';
  if(p.includes('office'))return '/office/'+role;
  if(p.includes('production'))return '/production';
  if(p.includes('deliveries'))return '/deliveries';
  return p.includes('sales')?'/showroom':'/showroom?view=fittings';
}

export function permissionsFor(role: string | null): readonly Permission[] {
  return role && Object.hasOwn(PERMISSIONS, role) ? PERMISSIONS[role as StaffRole] : [];
}
