import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import { runInvariants } from '../src/modules/integrity/checker';
import { recordSignals } from '../src/modules/abuse/signals';
import {
  expectOk,
  join,
  liveSeason,
  makeUser,
  resetDb,
  startTestApp,
  type TestApp,
} from './helpers';
import { grantInstance, grantItems } from './grant';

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

const inv = async (c: any) => (await c.get('/api/player')).body.inventory;
const qty = (i: any, k: string) => i.stacks.find((s: any) => s.itemKey === k)?.qty ?? 0;
const failed = async (id: string) => (await runInvariants(t.ctx, id)).filter((r) => !r.ok);

describe('trades with escrow', () => {
  it('escrows on create and swaps atomically on accept, including components', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Alice');
    const b = await makeUser(t, 'Bob');
    const pa = await join(a, 'miner');
    const pb = await join(b, 'explorer');
    const comp = s.definition.relic.components[0]!;
    await grantItems(t, s.id, pa, [{ item: 'iron_ore', qty: 10 }]);
    const inst = await grantInstance(t, s.id, pb, comp);
    const tr = expectOk(
      await a.post('/api/trades', {
        toPlayerName: 'bob',
        offer: [
          { itemKey: 'iron_ore', qty: 6 },
          { itemKey: 'gold', qty: 20 },
        ],
        request: [{ instanceId: inst }],
      }),
    );
    // Escrowed: Alice cannot sell or re-offer it.
    expect(qty(await inv(a), 'iron_ore')).toBe(4);
    const list = expectOk(await b.get('/api/trades')).trades;
    expect(list[0]).toMatchObject({ direction: 'incoming', fromName: 'Alice' });
    expect(list[0].request[0].itemKey).toBe(comp);
    expectOk(await b.post(`/api/trades/${tr.tradeId}/accept`));
    const ia = await inv(a);
    const ib = await inv(b);
    expect(ia.instances.map((i: any) => i.id)).toEqual([inst]);
    expect(ia.instances[0].provenance.length).toBe(2);
    expect(qty(ib, 'iron_ore')).toBe(6);
    expect(ib.gold).toBe(gameConfig.economy.startingGold + 20);
    expect((await b.post(`/api/trades/${tr.tradeId}/accept`)).status).toBe(409);
    expect(await failed(s.id)).toEqual([]);
  });

  it('accept fails cleanly if the counterparty lacks the requested items', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Ann');
    const b = await makeUser(t, 'Ben');
    const pa = await join(a, 'miner');
    await join(b, 'smith');
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 3 }]);
    const tr = expectOk(
      await a.post('/api/trades', {
        toPlayerName: 'Ben',
        offer: [{ itemKey: 'stone', qty: 3 }],
        request: [{ itemKey: 'coal', qty: 5 }],
      }),
    );
    expect((await b.post(`/api/trades/${tr.tradeId}/accept`)).status).toBe(409);
    // Nothing moved; escrow still holds the offer.
    expect(qty(await inv(a), 'stone')).toBe(0);
    expectOk(await b.post(`/api/trades/${tr.tradeId}/decline`));
    expect(qty(await inv(a), 'stone')).toBe(3);
    expect(await failed(s.id)).toEqual([]);
  });

  it('only the proposer can cancel; cannot offer what you lack', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Cat');
    const b = await makeUser(t, 'Dan');
    const pa = await join(a, 'miner');
    await join(b, 'smith');
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 3 }]);
    expect(
      (
        await a.post('/api/trades', {
          toPlayerName: 'Dan',
          offer: [{ itemKey: 'stone', qty: 4 }],
          request: [],
        })
      ).status,
    ).toBe(409);
    const tr = expectOk(
      await a.post('/api/trades', {
        toPlayerName: 'Dan',
        offer: [{ itemKey: 'stone', qty: 3 }],
        request: [],
      }),
    );
    expect((await b.post(`/api/trades/${tr.tradeId}/cancel`)).status).toBe(403);
    expectOk(await a.post(`/api/trades/${tr.tradeId}/cancel`));
    expect(qty(await inv(a), 'stone')).toBe(3);
    expect(
      (
        await a.post('/api/trades', {
          toPlayerName: 'Cat',
          offer: [{ itemKey: 'stone', qty: 1 }],
          request: [],
        })
      ).status,
    ).toBe(400);
  });

  it('the same component offered to many players can only move once', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Owner');
    const pa = await join(a, 'miner');
    const inst = await grantInstance(t, s.id, pa, s.definition.relic.components[0]!);
    const first = await a.post('/api/trades', {
      toPlayerName: 'Nobody',
      offer: [{ instanceId: inst }],
      request: [],
    });
    expect(first.status).toBe(404);
    const others = await Promise.all(Array.from({ length: 8 }, (_, i) => makeUser(t, `Rival${i}`)));
    for (const o of others) await join(o, 'smith');
    // Concurrent offers of the same instance: exactly one escrows it.
    const res = await Promise.all(
      others.map((o) =>
        a.post('/api/trades', { toPlayerName: o.name, offer: [{ instanceId: inst }], request: [] }),
      ),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    const ok = res.find((r) => r.status === 200)!;
    const target = others[res.indexOf(ok)]!;
    // Concurrent accept + cancel: one wins.
    const [acc, can] = await Promise.all([
      target.post(`/api/trades/${ok.body.tradeId}/accept`),
      a.post(`/api/trades/${ok.body.tradeId}/cancel`),
    ]);
    expect([acc.status, can.status].filter((x) => x === 200)).toHaveLength(1);
    const owners = await t.handle.db.execute<{ holder: string }>(
      sql`select holder from item_instances where id = ${inst}`,
    );
    expect(owners.rows[0]!.holder).toMatch(/^p:/);
    expect(await failed(s.id)).toEqual([]);
  });

  it('blocks trades between linked flagged accounts', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Main');
    const b = await makeUser(t, 'Alt');
    const pa = await join(a, 'miner');
    await join(b, 'smith');
    await recordSignals(t.handle.db, 'salt-salt', a.userId, { device: 'dev-1' });
    await recordSignals(t.handle.db, 'salt-salt', b.userId, { device: 'dev-1' });
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 3 }]);
    expect(
      (
        await a.post('/api/trades', {
          toPlayerName: 'Alt',
          offer: [{ itemKey: 'stone', qty: 1 }],
          request: [],
        })
      ).status,
    ).toBe(403);
    expect(
      (await a.post('/api/gifts', { toPlayerName: 'Alt', line: { itemKey: 'stone', qty: 1 } }))
        .status,
    ).toBe(403);
  });
});

describe('gifts', () => {
  it('gifts with daily caps; very new accounts cannot gift', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Giver', { ageHours: 48 });
    const b = await makeUser(t, 'Getter');
    const n = await makeUser(t, 'Fresh', { ageHours: 1 });
    const pa = await join(a, 'miner');
    await join(b, 'smith');
    await join(n, 'smith');
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 100 }]);
    expectOk(
      await a.post('/api/gifts', {
        toPlayerName: 'Getter',
        line: { itemKey: 'stone', qty: gameConfig.gifting.dailyUnitCapNew },
      }),
    );
    expect(
      (await a.post('/api/gifts', { toPlayerName: 'Getter', line: { itemKey: 'stone', qty: 1 } }))
        .status,
    ).toBe(409);
    expect(qty(await inv(b), 'stone')).toBe(gameConfig.gifting.dailyUnitCapNew);
    expect(
      (await n.post('/api/gifts', { toPlayerName: 'Getter', line: { itemKey: 'gold', qty: 1 } }))
        .status,
    ).toBe(403);
    expect(await failed(s.id)).toEqual([]);
  });
});
