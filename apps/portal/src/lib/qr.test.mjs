import assert from 'node:assert/strict';
import test from 'node:test';
import {qrModules, qrSvgPath} from './qr.ts';

const finder = (grid, x, y) => [0, 1, 2, 3, 4, 5, 6].every(i => grid[y][x + i] && grid[y + 6][x + i] && grid[y + i][x] && grid[y + i][x + 6]) && grid[y + 3][x + 3] && !grid[y + 1][x + 1];

test('picks the smallest version and draws finder, timing and dark-module patterns', () => {
  for (const [text, size] of [['HELLO', 21], ['x'.repeat(14), 21], ['x'.repeat(15), 25], ['x'.repeat(130), 49], ['x'.repeat(213), 57]]) {
    const grid = qrModules(text);
    assert.equal(grid.length, size, text.length + ' bytes');
    assert.ok(finder(grid, 0, 0) && finder(grid, size - 7, 0) && finder(grid, 0, size - 7));
    for (let i = 8; i < size - 8; i++) assert.equal(grid[6][i], i % 2 === 0);
    assert.equal(grid[size - 8][8], true);
  }
  assert.throws(() => qrModules('x'.repeat(214)), /too long/);
});

test('is deterministic and renders with a quiet zone', () => {
  const uri = 'otpauth://totp/NY%20Atelier%3Astaff%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NY%20Atelier';
  assert.deepEqual(qrModules(uri), qrModules(uri));
  const {path, size} = qrSvgPath(uri);
  assert.equal(size, qrModules(uri).length + 8);
  assert.match(path, /^M4 4h1v1h-1z/);
});
