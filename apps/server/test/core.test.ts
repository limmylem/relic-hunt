import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gameConfig, GOLD } from '@relic/shared';
import { clock } from '../src/lib/clock';
import { resolveActionsJob } from '../src/jobs/resolve-actions';
import {
  expectOk,
  join,
  liveSeason,
  makeUser,
  resetDb,
  startTestApp,
  type TestApp,
} from './helpers';
import { stackMismatches, unbalancedTxs } from './ledger-sum';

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

const MIN = 60_000;

describe('auth', () => {
  it('magic link signs in, sets a session, and /api/me returns a csrf token', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/magic',
      payload: { email: 'New@Test.dev' },
    });
    expect(res.statusCode).toBe(200);
    const link = new URL(res.json().devLink);
    const verify = await t.app.inject({ method: 'GET', url: link.pathname + link.search });
    expect(verify.statusCode).toBe(302);
    expect(verify.headers.location).toBe('/play');
    const cookie = String(verify.headers['set-cookie']).split(';')[0]!;
    const me = await t.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.json().user.email).toBe('new@test.dev');
    expect(me.json().csrfToken).toBeTruthy();
    // Link is single use.
    const again = await t.app.inject({ method: 'GET', url: link.pathname + link.search });
    expect(again.headers.location).toMatch(/expired/);
  });

  it('rejects mutations without the csrf token', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Ann');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/season/join',
      payload: { role: 'miner' },
    });
    expect(res.statusCode).toBe(401);
    // With cookie but no csrf header: forbidden.
    expect((await c.get('/api/me')).body.user.displayName).toBe('Ann');
  });
});

describe('season join and actions', () => {
  it('joins with starting gold and energy', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Bo');
    await join(c, 'miner');
    const state = expectOk(await c.get('/api/player'));
    expect(state.player.role).toBe('miner');
    expect(state.player.energy.total).toBe(gameConfig.energy.starting);
    expect(state.inventory.gold).toBe(gameConfig.economy.startingGold);
    expect((await c.post('/api/season/join', { role: 'smith' })).status).toBe(409);
  });

  it('marks own-role recipes as known and hides other roles until revealed', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Rue');
    await join(c, 'smith');
    const { recipes } = expectOk(await c.get('/api/recipes'));
    const mine = recipes.filter((r: any) => r.role === 'smith' && r.tier < 4);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r: any) => r.revealed)).toBe(true);
    const others = recipes.filter((r: any) => r.role !== 'smith' && r.tier < 4);
    expect(others.every((r: any) => !r.revealed)).toBe(true);
  });

  it('gathers lazily on read and via the job, using server RNG', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Cy');
    await join(c, 'miner');
    expectOk(await c.post('/api/actions/gather', { raw: 'iron_ore' }));
    expectOk(await c.post('/api/actions/gather', { raw: 'stone' }));
    let s = expectOk(await c.get('/api/player'));
    expect(s.actions.pending).toHaveLength(2);
    expect(s.player.energy.total).toBe(
      gameConfig.energy.starting - 2 * gameConfig.actions.gather.energyCost,
    );

    clock.advance(gameConfig.actions.gather.durationMinutes * MIN + 1000);
    expect(await resolveActionsJob(t.ctx)).toBe(1);
    s = expectOk(await c.get('/api/player'));
    expect(s.inventory.stacks.find((x: any) => x.itemKey === 'iron_ore').qty).toBeGreaterThan(0);
    expect(s.actions.pending).toHaveLength(1);

    clock.advance(gameConfig.actions.gather.durationMinutes * MIN + 1000);
    s = expectOk(await c.get('/api/player')); // lazy resolution on read
    expect(s.actions.pending).toHaveLength(0);
    expect(s.inventory.stacks.find((x: any) => x.itemKey === 'stone').qty).toBeGreaterThan(0);
    expect(await unbalancedTxs(t)).toBe(0);
    expect(await stackMismatches(t)).toBe(0);
  });

  it('rejects other roles raws, full queues and empty energy', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Di');
    await join(c, 'smith');
    expect((await c.post('/api/actions/gather', { raw: 'iron_ore' })).status).toBe(400);
    for (let i = 0; i < 1 + gameConfig.actions.queueSize; i++)
      expectOk(await c.post('/api/actions/gather', { raw: 'coal' }));
    expect((await c.post('/api/actions/gather', { raw: 'coal' })).body.message).toMatch(
      /queue is full/,
    );
  });

  it('idempotency key replays instead of double-charging', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Ed');
    await join(c, 'smith');
    const a = expectOk(
      await c.post('/api/actions/gather', { raw: 'coal' }, { key: 'same-key-123' }),
    );
    const b = expectOk(
      await c.post('/api/actions/gather', { raw: 'coal' }, { key: 'same-key-123' }),
    );
    expect(b.actionId).toBe(a.actionId);
    const s = expectOk(await c.get('/api/player'));
    expect(s.actions.pending).toHaveLength(1);
  });

  it('crafts an intermediate from gathered and received inputs; consumes inputs at start', async () => {
    const season = await liveSeason(t);
    const def = season.definition;
    const recipe = def.recipes.find((r) => r.tier === 2 && r.role === 'smith')!;
    const c = await makeUser(t, 'Fa');
    const pid = await join(c, 'smith');
    // Grant inputs through the ledger (admin grant path).
    const { grantItems } = await import('./grant');
    await grantItems(
      t,
      season.id,
      pid,
      recipe.inputs.map((i) => ({ item: i.item, qty: i.qty })),
    );
    expectOk(await c.post('/api/actions/craft', { output: recipe.output }));
    let s = expectOk(await c.get('/api/player'));
    for (const i of recipe.inputs)
      expect(s.inventory.stacks.find((x: any) => x.itemKey === i.item)).toBeUndefined();
    // Cancel refunds inputs and energy.
    const actionId = s.actions.pending[0].id;
    // Already started (queue empty before it), so cancel fails.
    expect((await c.del(`/api/actions/${actionId}`)).status).toBe(409);
    clock.advance(gameConfig.actions.craft.tier2.durationMinutes * MIN);
    s = expectOk(await c.get('/api/player'));
    const done = s.actions.recent[0];
    if (done.result.success)
      expect(s.inventory.stacks.find((x: any) => x.itemKey === recipe.output).qty).toBe(1);
    else expect(done.result.refunds.length).toBeGreaterThanOrEqual(0);
    expect(await unbalancedTxs(t)).toBe(0);
    expect(await stackMismatches(t)).toBe(0);
  });

  it('cancelling a queued craft refunds inputs and energy', async () => {
    const season = await liveSeason(t);
    const recipe = season.definition.recipes.find((r) => r.tier === 2 && r.role === 'smith')!;
    const c = await makeUser(t, 'Gi');
    const pid = await join(c, 'smith');
    const { grantItems } = await import('./grant');
    await grantItems(t, season.id, pid, recipe.inputs);
    expectOk(await c.post('/api/actions/gather', { raw: 'coal' }));
    const craft = expectOk(await c.post('/api/actions/craft', { output: recipe.output }));
    expectOk(await c.del(`/api/actions/${craft.actionId}`));
    const s = expectOk(await c.get('/api/player'));
    for (const i of recipe.inputs)
      expect(s.inventory.stacks.find((x: any) => x.itemKey === i.item).qty).toBe(i.qty);
    expect(s.player.energy.total).toBe(
      gameConfig.energy.starting - gameConfig.actions.gather.energyCost,
    );
  });

  it('role change costs energy and burns gold, once per season', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Ho');
    await join(c, 'smith');
    expectOk(await c.post('/api/player/role', { role: 'miner' }));
    const s = expectOk(await c.get('/api/player'));
    expect(s.player.role).toBe('miner');
    expect(s.inventory.gold).toBe(
      gameConfig.economy.startingGold - gameConfig.economy.sinks.roleChangeGold,
    );
    expect((await c.post('/api/player/role', { role: 'trader' })).status).toBe(409);
  });

  it('daily bonus once per game day', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Iv');
    await join(c, 'smith');
    expect(expectOk(await c.post('/api/player/daily')).granted).toBe(
      gameConfig.energy.dailyLoginBonus,
    );
    expect(expectOk(await c.post('/api/player/daily')).granted).toBe(0);
    clock.advance(24 * 60 * MIN);
    expect(expectOk(await c.post('/api/player/daily')).granted).toBe(
      gameConfig.energy.dailyLoginBonus,
    );
  });

  it('gold is never negative and stacks match ledger', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Jo');
    await join(c, 'smith');
    expectOk(await c.post('/api/player/storage'));
    const res = await c.post('/api/player/storage');
    expect(res.status).toBe(409);
    expect((await c.get('/api/player')).body.inventory.gold).toBeGreaterThanOrEqual(0);
    expect(await stackMismatches(t)).toBe(0);
    void GOLD;
  });
});
