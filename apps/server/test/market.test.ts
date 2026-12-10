import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import { checkAndPause, runInvariants } from '../src/modules/integrity/checker';
import {
  expectOk,
  join,
  liveSeason,
  makeUser,
  resetDb,
  startTestApp,
  type TestApp,
} from './helpers';
import { grantItems } from './grant';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDb(t);
});

const gold = async (c: any) => (await c.get('/api/player')).body.inventory.gold as number;
const qtyOf = async (c: any, item: string) =>
  ((await c.get('/api/player')).body.inventory.stacks.find((s: any) => s.itemKey === item)?.qty ??
    0) as number;
const allOk = async (seasonId: string) =>
  (await runInvariants(t.ctx, seasonId)).filter((r) => !r.ok);

describe('order book', () => {
  it('matches a buy against resting sells at maker price, burns the fee, refunds improvement', async () => {
    const s = await liveSeason(t);
    const seller = await makeUser(t, 'Sel');
    const buyer = await makeUser(t, 'Buy');
    const sp = await join(seller, 'miner');
    await join(buyer, 'smith');
    await grantItems(t, s.id, sp, [{ item: 'iron_ore', qty: 10 }]);
    expectOk(
      await seller.post('/api/market/orders', {
        itemKey: 'iron_ore',
        side: 'sell',
        price: 10,
        qty: 4,
      }),
    );
    expectOk(
      await seller.post('/api/market/orders', {
        itemKey: 'iron_ore',
        side: 'sell',
        price: 12,
        qty: 4,
      }),
    );
    const res = expectOk(
      await buyer.post('/api/market/orders', {
        itemKey: 'iron_ore',
        side: 'buy',
        price: 12,
        qty: 6,
      }),
    );
    expect(res.filled).toBe(6);
    // 4 @ 10 + 2 @ 12 = 64 paid.
    const start = gameConfig.economy.startingGold;
    expect(await gold(buyer)).toBe(start - 64);
    const fee =
      Math.floor(40 * gameConfig.economy.market.feeRate) +
      Math.floor(24 * gameConfig.economy.market.feeRate);
    expect(await gold(seller)).toBe(start + 64 - fee);
    expect(await qtyOf(buyer, 'iron_ore')).toBe(6);
    expect(await qtyOf(seller, 'iron_ore')).toBe(2); // 2 still escrowed in the 12 order
    expect(await allOk(s.id)).toEqual([]);
  });

  it('rests unfilled orders and cancelling refunds escrow', async () => {
    const s = await liveSeason(t);
    const b = await makeUser(t, 'Bid');
    await join(b, 'smith');
    const o = expectOk(
      await b.post('/api/market/orders', { itemKey: 'herbs', side: 'buy', price: 5, qty: 10 }),
    );
    expect(o.status).toBe('open');
    expect(await gold(b)).toBe(gameConfig.economy.startingGold - 50);
    const book = expectOk(await b.get('/api/market/herbs'));
    expect(book.book.bids[0]).toMatchObject({ price: 5, qty: 10 });
    expectOk(await b.del(`/api/market/orders/${o.orderId}`));
    expect(await gold(b)).toBe(gameConfig.economy.startingGold);
    expect((await b.del(`/api/market/orders/${o.orderId}`)).status).toBe(409);
    expect(await allOk(s.id)).toEqual([]);
  });

  it('IOC does not rest, self-trades are skipped, cannot sell what you lack', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Ali');
    const pa = await join(a, 'miner');
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 5 }]);
    expectOk(
      await a.post('/api/market/orders', { itemKey: 'stone', side: 'sell', price: 3, qty: 5 }),
    );
    const ioc = expectOk(
      await a.post('/api/market/orders', {
        itemKey: 'stone',
        side: 'buy',
        price: 3,
        qty: 2,
        ioc: true,
      }),
    );
    expect(ioc).toMatchObject({ filled: 0, status: 'cancelled' });
    expect(
      (await a.post('/api/market/orders', { itemKey: 'stone', side: 'sell', price: 3, qty: 1 }))
        .status,
    ).toBe(409);
    expect(
      (await a.post('/api/market/orders', { itemKey: 'relic', side: 'sell', price: 3, qty: 1 }))
        .status,
    ).toBe(400);
    expect(await allOk(s.id)).toEqual([]);
  });

  it('new accounts cannot use the market', async () => {
    await liveSeason(t);
    const n = await makeUser(t, 'Newb', { ageHours: 0 });
    await join(n, 'miner');
    expect(
      (await n.post('/api/market/orders', { itemKey: 'stone', side: 'buy', price: 3, qty: 1 }))
        .status,
    ).toBe(403);
  });

  it('concurrent buyers never overfill a listing', async () => {
    const s = await liveSeason(t);
    const seller = await makeUser(t, 'Seller');
    const sp = await join(seller, 'miner');
    await grantItems(t, s.id, sp, [{ item: 'crystal', qty: 5 }]);
    expectOk(
      await seller.post('/api/market/orders', {
        itemKey: 'crystal',
        side: 'sell',
        price: 10,
        qty: 5,
      }),
    );
    const buyers = await Promise.all(Array.from({ length: 12 }, (_, i) => makeUser(t, `B${i}`)));
    for (const b of buyers) await join(b, 'smith');
    const results = await Promise.all(
      buyers.map((b) =>
        b.post('/api/market/orders', {
          itemKey: 'crystal',
          side: 'buy',
          price: 10,
          qty: 1,
          ioc: true,
        }),
      ),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.reduce((n, r) => n + r.body.filled, 0)).toBe(5);
    const held = await t.handle.db.execute<{ n: number }>(
      sql`select coalesce(sum(qty),0)::int as n from inventory_stacks where item_key = 'crystal' and holder like 'p:%'`,
    );
    expect(held.rows[0]!.n).toBe(5);
    expect(await allOk(s.id)).toEqual([]);
  });
});

describe('npc traders', () => {
  it('buys raws (faucet) and sells (sink) with a spread, and limits volume', async () => {
    const s = await liveSeason(t);
    const c = await makeUser(t, 'Npcer');
    const pc = await join(c, 'miner');
    await grantItems(t, s.id, pc, [{ item: 'iron_ore', qty: 100 }]);
    const q = expectOk(await c.get('/api/market/iron_ore')).npc;
    expect(q.sellPrice).toBeGreaterThan(q.buyPrice);
    const sold = expectOk(
      await c.post('/api/market/npc', {
        itemKey: 'iron_ore',
        side: 'sell',
        qty: 10,
        expectedPrice: q.buyPrice,
      }),
    );
    expect(await gold(c)).toBe(gameConfig.economy.startingGold + sold.total);
    // Price moved down after selling: an old expected buy price is now too high.
    const q2 = expectOk(await c.get('/api/market/iron_ore')).npc;
    expect(q2.buyPrice).toBeLessThanOrEqual(q.buyPrice);
    // Volume cap.
    const big = await c.post('/api/market/npc', {
      itemKey: 'iron_ore',
      side: 'sell',
      qty: gameConfig.economy.npc.dailyVolume,
      expectedPrice: 1,
    });
    expect(big.status).toBe(409);
    // Rares are not NPC-tradable.
    expect(
      (
        await c.post('/api/market/npc', {
          itemKey: 'iron_ore__rare',
          side: 'sell',
          qty: 1,
          expectedPrice: 1,
        })
      ).status,
    ).toBe(400);
    expect(await allOk(s.id)).toEqual([]);
  });
});

describe('invariant checker', () => {
  it('passes on a clean season and pauses the season when a stack is tampered with', async () => {
    const s = await liveSeason(t);
    const c = await makeUser(t, 'Tam');
    await join(c, 'miner');
    expect((await checkAndPause(t.ctx, s.id)).ok).toBe(true);
    await t.handle.db.execute(
      sql`update inventory_stacks set qty = qty + 1000 where item_key = 'gold'`,
    );
    const res = await checkAndPause(t.ctx, s.id);
    expect(res.ok).toBe(false);
    expect(res.results.find((r) => r.name === 'stacks_match_ledger')!.ok).toBe(false);
    const cur = expectOk(await c.get('/api/season/current'));
    expect(cur.season.status).toBe('paused');
    // Gameplay is frozen while paused.
    expect((await c.post('/api/actions/gather', { raw: 'stone' })).status).toBe(409);
  });
});
