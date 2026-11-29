import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/index';
import fixtures from '../fixtures/public-catalogue.json';
import { assertRecorded, seedCatalogue } from './helpers';

afterEach(()=>vi.restoreAllMocks());
type CatalogueBody={revision:number;products:{priceMinor:number}[]};
const configured={...env,NY_STAFF_PORTAL_URL:'https://studio.example.test/'};
async function golden(name: keyof typeof fixtures) {
  vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-10T12:00:00Z'));
  await seedCatalogue(fixtures[name].input);
  const response=await app.request('/api/shop/catalogue',{},configured);
  expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('no-cache');
  expect(await response.clone().json()).toEqual(fixtures[name].expected);
  return response;
}

describe('ShopCatalogueTest',()=>{
  it('public catalogue omits staff fields and marks unverified stock sold out',async()=>{
    const response=await golden('base');await assertRecorded(response,'/api/shop/catalogue');
    const body=await response.text();for(const field of ['PRIVATE-1','PRIVATE-2','wordpressId','sourceUrl','reorderAt','quantity','stockVerified','variant-1']) expect(body).not.toContain(field);
  });
  it('a new revision returns the new price',async()=>{
    await seedCatalogue(fixtures.base.input,1);expect((await (await app.request('/api/shop/catalogue',{},configured)).json() as CatalogueBody).products[0].priceMinor).toBe(120000);
    const next=structuredClone(fixtures.base.input);next.inventory.products[0].price=1300;
    await seedCatalogue(next,2);const body=await (await app.request('/api/shop/catalogue',{},configured)).json() as CatalogueBody;expect(body.revision).toBe(2);expect(body.products[0].priceMinor).toBe(130000);
  });
  it('studio photo paths become full portal addresses',()=>golden('photos'));
  it('each site features at most one collection in display order',()=>golden('featured'));
  it('a collection can lead with a launch video and a story',()=>golden('story'));
  it('site heroes are shared only when custom and safe',()=>golden('heroes'));
  it('new arrivals drop out after their new until day',()=>golden('arrivals'));
  it('the old feature on home flag still features the store and app',()=>golden('legacy'));
  it('uninitialised catalogue returns empty lists',async()=>{
    const response=await app.request('/api/shop/catalogue',{},configured);
    expect(await response.clone().json()).toEqual({revision:0,currency:'GHS',products:[],collections:[],promotions:[]});await assertRecorded(response,'/api/shop/catalogue');
  });
  it('matches Laravel Unicode grouping, offers, legacy defaults and stock aggregation',()=>golden('edge'));
});
