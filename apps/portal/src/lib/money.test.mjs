import assert from "node:assert/strict";
import test from "node:test";
import { compactMoney } from "./money.ts";

test("amounts under a thousand stay exact", () => {
  assert.equal(compactMoney(95000), "GHS 950");
  assert.equal(compactMoney(1999), "GHS 19.99");
  assert.equal(compactMoney(0), "GHS 0");
});
test("thousands use k and millions use m", () => {
  assert.equal(compactMoney(100000), "GHS 1k");
  assert.equal(compactMoney(120000), "GHS 1.2k");
  assert.equal(compactMoney(11810000), "GHS 118.1k");
  assert.equal(compactMoney(250000000), "GHS 2.5m");
  assert.equal(compactMoney(99996000), "GHS 1m");
  assert.equal(compactMoney(-1095000), "-GHS 11k");
});
