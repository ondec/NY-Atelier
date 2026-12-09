import { describe, expect, it } from 'vitest';
import { imageStructureOk } from '../../../packages/shared/hero-media';
import { JPEG, PNG } from './records/helpers';

const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const page = ascii('<html><script>alert(1)</script></html>');
const box = (type: string, body: number[]) => [...u32(8 + body.length), ...ascii(type), ...body];
const GIF = Uint8Array.from([...ascii('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
const webp = (chunks: number[]) => Uint8Array.from([...ascii('RIFF'), ...le32(4 + chunks.length), ...ascii('WEBP'), ...chunks]);
const WEBP = webp([...ascii('VP8L'), ...le32(5), 0x2f, 0, 0, 0, 0, 0]);
const HEIC = Uint8Array.from([...box('ftyp', [...ascii('heic'), 0, 0, 0, 0, ...ascii('mif1heic')]), ...box('meta', [0, 0, 0, 0]), ...box('mdat', [1, 2, 3, 4])]);

describe('whole-file image structure check', () => {
  it.each([['image/jpeg', JPEG], ['image/png', PNG], ['image/gif', GIF], ['image/webp', WEBP], ['image/heic', HEIC]] as const)('accepts a complete %s and refuses it with a page appended or cut short', (type, image) => {
    expect(imageStructureOk(image, type)).toBe(true);
    expect(imageStructureOk(Uint8Array.from([...image, ...page]), type)).toBe(false);
    expect(imageStructureOk(Uint8Array.from([...image, 0]), type)).toBe(false);
    expect(imageStructureOk(image.subarray(0, image.length - 3), type)).toBe(false);
  });

  it('refuses a valid header followed by something else, wrong types and broken lengths', () => {
    expect(imageStructureOk(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...page]), 'image/jpeg')).toBe(false);
    expect(imageStructureOk(Uint8Array.from([...PNG.subarray(0, 8), ...page]), 'image/png')).toBe(false);
    expect(imageStructureOk(JPEG, 'image/png')).toBe(false);
    expect(imageStructureOk(PNG, 'image/svg+xml')).toBe(false);
    expect(imageStructureOk(PNG, 'video/mp4')).toBe(false);
    // A JPEG with no image frame (just markers) is not a photo.
    expect(imageStructureOk(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]), 'image/jpeg')).toBe(false);
    // A PNG chunk claiming more bytes than the file holds.
    const long = Uint8Array.from(PNG); long.set(u32(0x7fff0000), 33);
    expect(imageStructureOk(long, 'image/png')).toBe(false);
    // RIFF size that hides extra data, and HEIC without the metadata box.
    expect(imageStructureOk(webp([...ascii('VP8L'), ...le32(5), 0x2f, 0, 0, 0, 0, 0, ...ascii('ZIPX'), ...le32(0)]).subarray(0, WEBP.length), 'image/webp')).toBe(false);
    expect(imageStructureOk(Uint8Array.from(box('ftyp', ascii('heicmif1'))), 'image/heic')).toBe(false);
    expect(imageStructureOk(new Uint8Array(), 'image/jpeg')).toBe(false);
  });
});
