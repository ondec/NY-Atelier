import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../../packages/shared/permissions';
import expectedPermissions from './fixtures/laravel-permissions.json';
import expectedLimits from './fixtures/laravel-route-limits.json';
import { ROUTE_LIMITS } from '../src/http/route-limits';

describe('Laravel compatibility snapshots',()=>{
  it('keeps StaffAccess PERMISSIONS verbatim',()=>{ expect(PERMISSIONS).toEqual(expectedPermissions); });
  it('keeps every inherited route throttle number and period',()=>{
    for(const [key,policy] of Object.entries(expectedLimits)) {
      const actual=ROUTE_LIMITS[key as keyof typeof ROUTE_LIMITS];
      expect({ max:actual.max,perSeconds:actual.perSeconds }).toEqual({ max:policy.max,perSeconds:policy.perSeconds });
    }
  });
  it('uses exact global counters on the security endpoints',()=>{
    const exact=Object.entries(ROUTE_LIMITS).filter(([,policy])=>policy.exact).map(([key])=>key);
    expect(exact).toHaveLength(14);
    expect(exact).toEqual(expect.arrayContaining(['PUT /api/customer/auth/password','POST /api/customer/auth/login','POST /api/staff/auth/reset-password','POST /api/consultations/{id}/reply']));
    expect(ROUTE_LIMITS['GET /api/shop/catalogue'].exact).toBe(false);
  });
});
