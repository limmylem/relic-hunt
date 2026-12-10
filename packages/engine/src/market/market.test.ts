import { describe, expect, it } from 'vitest';
import { gameConfig } from '@relic/shared';
import { matchOrder, marketFee, type BookOrder } from './matching';
import { applyNpcFlow, decayDrift, npcQuote } from './npc';

const t = (s: number) => new Date(1_700_000_000_000 + s * 1000);
const sell = (id: string, price: number, qty: number, s = 0, playerId = `p-${id}`): BookOrder => ({
  id,
  playerId,
  side: 'sell',
  price,
  qty,
  createdAt: t(s),
});

describe('matchOrder', () => {
  it('fills best price first, then oldest, at maker price', () => {
    const book = [sell('a', 12, 5, 0), sell('b', 10, 2, 5), sell('c', 10, 3, 1)];
    const res = matchOrder({ playerId: 'buyer', side: 'buy', price: 12, qty: 6 }, book);
    expect(res.fills).toEqual([
      { makerOrderId: 'c', makerPlayerId: 'p-c', qty: 3, price: 10 },
      { makerOrderId: 'b', makerPlayerId: 'p-b', qty: 2, price: 10 },
      { makerOrderId: 'a', makerPlayerId: 'p-a', qty: 1, price: 12 },
    ]);
    expect(res.remaining).toBe(0);
  });
  it('does not cross worse prices', () => {
    const res = matchOrder({ playerId: 'buyer', side: 'buy', price: 9, qty: 1 }, [
      sell('a', 10, 5),
    ]);
    expect(res.fills).toEqual([]);
    expect(res.remaining).toBe(1);
  });
  it('skips self trades', () => {
    const res = matchOrder({ playerId: 'me', side: 'buy', price: 20, qty: 2 }, [
      sell('a', 10, 5, 0, 'me'),
      sell('b', 11, 5),
    ]);
    expect(res.fills.map((f) => f.makerOrderId)).toEqual(['b']);
  });
  it('sell side hits highest bids', () => {
    const bids: BookOrder[] = [
      { id: 'x', playerId: 'p1', side: 'buy', price: 8, qty: 1, createdAt: t(0) },
      { id: 'y', playerId: 'p2', side: 'buy', price: 9, qty: 1, createdAt: t(1) },
    ];
    const res = matchOrder({ playerId: 'me', side: 'sell', price: 8, qty: 2 }, bids);
    expect(res.fills.map((f) => [f.makerOrderId, f.price])).toEqual([
      ['y', 9],
      ['x', 8],
    ]);
  });
  it('conserves quantity', () => {
    const book = Array.from({ length: 20 }, (_, i) => sell(`o${i}`, 5 + (i % 4), 1 + (i % 3), i));
    const res = matchOrder({ playerId: 'b', side: 'buy', price: 7, qty: 25 }, book);
    expect(res.fills.reduce((s, f) => s + f.qty, 0) + res.remaining).toBe(25);
  });
});

describe('fees and npc', () => {
  it('fee rounds down', () => {
    expect(marketFee(100, 0.05)).toBe(5);
    expect(marketFee(19, 0.05)).toBe(0);
  });
  it('npc spread brackets the reference', () => {
    const q = npcQuote(100, 0, 1, gameConfig);
    expect(q.buyPrice).toBeLessThan(100);
    expect(q.sellPrice).toBeGreaterThan(100);
  });
  it('npc never quotes a buy above its sell, even for cheap items', () => {
    const q = npcQuote(1, -0.5, 1, gameConfig);
    expect(q.buyPrice).toBeGreaterThanOrEqual(1);
    expect(q.sellPrice).toBeGreaterThan(q.buyPrice);
  });
  it('flow moves drift and is clamped; drift decays', () => {
    expect(applyNpcFlow(0, 10, true, gameConfig)).toBeLessThan(0);
    expect(applyNpcFlow(0, 10, false, gameConfig)).toBeGreaterThan(0);
    expect(applyNpcFlow(0, 1e9, false, gameConfig)).toBe(gameConfig.economy.npc.maxDrift);
    expect(Math.abs(decayDrift(0.2, 24, gameConfig))).toBeLessThan(0.2);
  });
});
