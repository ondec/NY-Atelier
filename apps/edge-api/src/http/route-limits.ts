// Source: Laravel route:list on 29 November 2026; includes inherited ThrottlePerRoute middleware.
// M2: password changes also use exact admission before bcrypt, per Benjamin's password decision.
import { throttle } from './rate-limit';

export const ROUTE_LIMITS = {
  "POST /api/consultations": {
    "max": 5,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/consultations/{id}/reply": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/consultations/{id}/view": {
    "max": 30,
    "perSeconds": 60,
    "exact": true
  },
  "GET /api/customer/auth/link": {
    "max": 30,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/customer/auth/login": {
    "max": 20,
    "perSeconds": 60,
    "exact": true
  },
  "PATCH /api/customer/auth/me": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/customer/auth/passkey/login": {
    "max": 20,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/customer/auth/passkey/login/options": {
    "max": 20,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/customer/auth/passkeys": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/customer/auth/passkeys/options": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "DELETE /api/customer/auth/passkeys/{id}": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "PUT /api/customer/auth/password": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/customer/auth/start": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/customer/auth/verify": {
    "max": 30,
    "perSeconds": 60,
    "exact": true
  },
  "GET /api/customer/consultations": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/customer/consultations": {
    "max": 10,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/customer/consultations/{id}": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "GET /api/customer/orders": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/consultations": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/consultations/{id}/customer": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/consultations/{id}/staff": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/customers": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/customers/{customer}": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/customers/{customer}/measurements": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/deliveries/route": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/deliveries/start": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/deliveries/{reference}/claim": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/deliveries/{reference}/delivered": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/deliveries/{reference}/postpone": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/delivery-settings/start-points": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/delivery-settings/start-points/{point}": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/delivery-settings/zones": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/delivery-settings/zones/{zone}": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/front-desk/seen": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/orders": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/orders/{reference}/attachments": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "DELETE /api/demo/staff/orders/{reference}/attachments/{attachment}": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/orders/{reference}/brief": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/orders/{reference}/courier": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/orders/{reference}/delivery-zone": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/orders/{reference}/needs-alteration": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/orders/{reference}/send-to-production": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/orders/{reference}/workflow": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/production/seen": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/production/{reference}/return": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/production/{reference}/tailor": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/production/{reference}/to-reception": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/production/{reference}/workflow": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/finances/entries": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/finances/entries/{id}": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/finances/entries/{id}/void": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/finances/bills": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/finances/bills/{id}": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/finances/bills/{id}/pay": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/orders/{reference}/payments": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/salaries": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/salaries/{id}": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "PUT /api/demo/staff/size-charts": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/studio/catalogue/transfer": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/studio/catalogue/transfer/{backup}/undo": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/studio/orders": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/studio/sales": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/team/invitations": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/team/{member}/deactivate": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/team/{member}/invitation": {
    "max": 20,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/team/{member}/remove": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/demo/staff/team/{member}/reactivate": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "PATCH /api/demo/staff/team/{member}/role": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  },
  "GET /api/shop/catalogue": {
    "max": 60,
    "perSeconds": 60,
    "exact": false
  },
  "POST /api/staff/auth/activate": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/activation": {
    "max": 30,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/forgot-password": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/login": {
    "max": 30,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/reset-password": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/two-factor/verify": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/two-factor/setup": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/two-factor/confirm": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/staff/auth/two-factor/disable": {
    "max": 10,
    "perSeconds": 60,
    "exact": true
  },
  "POST /api/demo/staff/team/{member}/two-factor/reset": {
    "max": 30,
    "perSeconds": 60,
    "exact": false
  }
} as const;

export function throttleRoute(key: keyof typeof ROUTE_LIMITS) {
  const policy = ROUTE_LIMITS[key];
  const name = key.slice(key.indexOf(' ') + 1);
  return throttle(name, policy.max, policy.perSeconds, { exact: policy.exact });
}
