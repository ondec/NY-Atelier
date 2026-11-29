import { env } from 'cloudflare:test';
import { describe,expect,it } from 'vitest';
import app from '../../src/index';
import { assertRecorded,seedCatalogue } from './helpers';

describe('SizeChartPublicationTest (public reads)',()=>{
  it('an empty publication keeps its maps as objects',async()=>{
    const response=await app.request('/api/size-charts',{},env);expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.clone().json()).toEqual({version:'1.0',revision:0,charts:[],products:{},collections:{}});await assertRecorded(response,'/api/size-charts');
  });
  it('collection defaults follow the current collection garments',async()=>{
    await seedCatalogue({collections:[{id:'clover',productIds:['shop-ember','shop-amani']}]});
    const publication={version:'1.0',revision:1,charts:[{id:'staff-product-ember-1',gender:'men',category:'trousers',rows:[]}],products:{ember:{gender:'men',category:'trousers',chartId:'staff-product-ember-1'}},collections:{'clover:men':{productIds:['ember'],profile:{gender:'men',category:'trousers'}}}};
    await env.DB.prepare('INSERT INTO size_chart_publications (id,payload,revision) VALUES (1,?,1)').bind(JSON.stringify(publication)).run();
    const response=await app.request('/api/size-charts',{},env);
    expect((await response.clone().json() as {collections:Record<string,{productIds:string[]}>}).collections['clover:men'].productIds).toEqual(['ember','amani']);await assertRecorded(response,'/api/size-charts');
    const stored=await env.DB.prepare('SELECT payload FROM size_chart_publications WHERE id=1').first<{payload:string}>();expect(JSON.parse(stored!.payload).collections['clover:men'].productIds).toEqual(['ember']);
  });
});
