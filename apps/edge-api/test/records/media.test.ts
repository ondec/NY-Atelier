import { describe,expect,it } from 'vitest';
import laravel from '../fixtures/fittings-config.json';
import { MEASUREMENTS,PIECES,TEMPLATES } from '../../src/modules/records/fittings';
import { clientName,parseRange,sniff } from '../../src/modules/records/media';

const bytes=(...parts:(string|number[])[])=>new Blob(parts.map(p=>typeof p==='string'?new TextEncoder().encode(p):new Uint8Array(p)));
const box=(brand:string)=>bytes([0,0,0,0x18],'ftyp'+brand,[0,0,0,0]);
describe('Fitting config and media checks',()=>{
 it('copies Laravel fitting fields, templates and pieces in order',()=>{
  expect(JSON.stringify({t:TEMPLATES,p:PIECES,m:MEASUREMENTS})).toBe(JSON.stringify(laravel));
 });
 it.each([
  [bytes([0xff,0xd8,0xff,0xdb]),'image/jpeg'],[bytes([0x89],'PNG',[0x0d,0x0a,0x1a,0x0a]),'image/png'],[bytes('GIF89a'),'image/gif'],[bytes('RIFF',[1,2,3,4],'WEBPVP8 '),'image/webp'],
  [box('heic'),'image/heic'],[box('mif1'),'image/heif'],[box('qt  '),'video/quicktime'],[box('mp42'),'video/mp4'],[bytes([0,0,0,8],'moov'),'video/quicktime'],
  [bytes([0x1a,0x45,0xdf,0xa3,0x9f,0x42,0x82,0x84],'webm'),'video/webm'],[bytes([0x1a,0x45,0xdf,0xa3],'matroska'),null],[box('M4V '),null],
  [bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'),null],[bytes('%PDF-1.7'),null],[bytes([0,0,0,0]),null],[bytes(''),null],
 ])('recognises the file bytes (%#)',async(blob,type)=>{expect(await sniff(blob)).toBe(type);});
 it('keeps Laravel file names and byte ranges',()=>{
  expect(clientName('C:\\Users\\a\\photo.jpg')).toBe('photo.jpg');expect(clientName('x'.repeat(200))).toBe('x'.repeat(175));
  expect(parseRange('bytes=0-9',100)).toEqual({offset:0,length:10});expect(parseRange('bytes=90-200',100)).toEqual({offset:90,length:10});
  expect(parseRange('bytes=-10',100)).toEqual({offset:90,length:10});expect(parseRange('bytes=100-',100)).toBe('unsatisfiable');
  expect(parseRange('bytes=0-1,5-6',100)).toBeNull();expect(parseRange('items=0-1',100)).toBeNull();expect(parseRange(undefined,100)).toBeNull();
 });
});
