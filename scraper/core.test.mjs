// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, toStdUnitPrice } from './lib.mjs';
import { matchStores } from './match.mjs';
import { signals } from './signals.mjs';

test('pack sizes', () => {
  assert.deepEqual(parseSize('500g'), { qty: 500, unit: 'g' });
  assert.deepEqual(parseSize('1.25L'), { qty: 1250, unit: 'ml' });
  assert.deepEqual(parseSize('6 x 375mL'), { qty: 2250, unit: 'ml' });
  assert.deepEqual(parseSize('12 Pack'), { qty: 12, unit: 'ea' });
  assert.equal(parseSize('Min. 250g bag')?.qty, 250);
  assert.equal(parseSize('assorted'), null);
});

test('unit prices end up per kg, per L or each', () => {
  assert.deepEqual(toStdUnitPrice(1.2, '100G'), { price: 12, per: 'kg' });
  assert.deepEqual(toStdUnitPrice(1.65, '1L'), { price: 1.65, per: 'L' });
  assert.deepEqual(toStdUnitPrice(0.5, '100mL'), { price: 5, per: 'L' });
  assert.deepEqual(toStdUnitPrice(0.8, '1EA'), { price: 0.8, per: 'ea' });
});

test('matching: same brand and size, and house brand against house brand', () => {
  const w = [
    { id: 'w1', brand: 'Woolworths', name: 'Woolworths Full Cream Milk 3L', size: '3L' },
    { id: 'w2', brand: 'Cadbury', name: 'Cadbury Dairy Milk Chocolate Block 180g', size: '180g' },
    { id: 'w3', brand: 'Cadbury', name: 'Cadbury Caramilk Block 180g', size: '180g' },
  ];
  const c = [
    { id: 'c1', brand: 'Coles', name: 'Coles Full Cream Milk 3L', size: '3L' },
    { id: 'c2', brand: 'Cadbury', name: 'Cadbury Dairy Milk Chocolate Block 180g', size: '180g' },
    { id: 'c9', brand: 'Cadbury', name: 'Cadbury Dairy Milk Chocolate Block 360g', size: '360g' },
  ];
  const m = matchStores(w, c);
  assert.equal(m.get('w1'), 'c1');
  assert.equal(m.get('w2'), 'c2');
  assert.equal(m.get('c2'), 'w2');
  assert.equal(m.get('w3'), undefined); // Caramilk is not Dairy Milk
});

test('matching: different flavours of the same product do not pair', () => {
  const w = [{ id: 'w1', brand: 'Farmers Union', name: 'Farmers Union Greek Style Yoghurt Pouch Honey 130g', size: '130g' }];
  const c = [{ id: 'c1', brand: 'Farmers Union', name: 'Farmers Union Greek Style Yoghurt Pouch Mango 130g', size: '130g' }];
  assert.equal(matchStores(w, c).get('w1'), undefined);
  const c2 = [{ id: 'c2', brand: 'Farmers Union', name: 'Farmers Union Greek Style Yoghurt Pouch Honey 130g', size: '130g' }];
  assert.equal(matchStores(w, c2).get('w1'), 'c2');
});

test('fake special: was-price higher than anything it sold for', () => {
  const h = [['2026-09-01', 5, null], ['2026-11-20', 6, null], ['2026-11-26', 3.5, 7]];
  assert.equal(signals(h, { price: 3.5, was: 7 }, '2026-12-01').fake, true);
  const honest = [['2026-09-01', 7, null], ['2026-11-26', 3.5, 7]];
  assert.equal(signals(honest, { price: 3.5, was: 7 }, '2026-12-01').fake, false);
});

test('timing: unknown without 4 weeks of history, good at the low', () => {
  assert.equal(signals([['2026-11-25', 4, null]], { price: 4 }, '2026-12-01').timing, 'unknown');
  const h = [['2026-09-01', 5, null], ['2026-11-26', 3.5, 5]];
  assert.equal(signals(h, { price: 3.5 }, '2026-12-01').timing, 'good');
  const high = [['2026-09-01', 4, null], ['2026-11-26', 5, null]];
  assert.equal(signals(high, { price: 5 }, '2026-12-01').timing, 'wait');
});

test('IGA was-price from its special label', async () => {
  const { wasFromLabel } = await import('./iga.mjs');
  assert.equal(wasFromLabel(15, '20% Off'), 18.75);
  assert.equal(wasFromLabel(3, 'Save $1.50'), 4.5);
  assert.equal(wasFromLabel(2.5, '1/2 Price'), 5);
  assert.equal(wasFromLabel(4, 'Buy 2 for $7'), null);
});

test('house brands across all four chains match each other', async () => {
  const { groupStores } = await import('./match.mjs');
  const g = groupStores({
    woolies: [{ id: 'w1', brand: 'Woolworths', name: 'Woolworths Full Cream Milk 2L', size: '2L' }],
    coles: [{ id: 'c1', brand: 'Coles', name: 'Coles Full Cream Milk 2L', size: '2L' }],
    aldi: [{ id: 'a1', brand: 'Farmdale', name: 'Farmdale Full Cream Milk 2L', size: '2 L' }],
    iga: [{ id: 'i1', brand: 'Community Co', name: 'Community Co Full Cream Milk', size: '2l' }],
  });
  assert.deepEqual([g.get('c1'), g.get('a1'), g.get('i1')], ['w1', 'w1', 'w1']);
});
