import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { gameConfig } from '@relic/shared';
import { clock } from '../src/lib/clock';
import { seasonTick } from '../src/modules/seasons/lifecycle';
import { runInvariants } from '../src/modules/integrity/checker';
import { seasons } from '../src/db/schema';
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

const MIN = 60_000;

describe('ritual and season end', () => {
  it('needs all 7 components; locks them; completes after the countdown; records winners', async () => {
    const s = await liveSeason(t);
    const comps = s.definition.relic.components;
    const win = await makeUser(t, 'Winner');
    const helper = await makeUser(t, 'Helper');
    const pw = await join(win, 'trader');
    const ph = await join(helper, 'smith');
    await grantItems(t, s.id, pw, [{ item: 'gold', qty: gameConfig.economy.sinks.altarGold }]);
    // The helper crafted one component and traded it over.
    const helperInst = await grantInstance(t, s.id, ph, comps[0]!);
    const tr = expectOk(
      await helper.post('/api/trades', {
        toPlayerName: 'Winner',
        offer: [{ instanceId: helperInst }],
        request: [],
      }),
    );
    expectOk(await win.post(`/api/trades/${tr.tradeId}/accept`));
    for (const c of comps.slice(1, 6)) await grantInstance(t, s.id, pw, c);
    const missing = await win.post('/api/ritual/start');
    expect(missing.status).toBe(409);
    expect(missing.body.details.missing).toEqual([comps[6]]);
    await grantInstance(t, s.id, pw, comps[6]!);

    const started = expectOk(await win.post('/api/ritual/start'));
    expect((await win.post('/api/ritual/start')).status).toBe(409);
    const spec = expectOk(await win.get('/api/public/spectate'));
    expect(spec.season.status).toBe('ritual');
    expect(spec.ritual.playerName).toBe('Winner');
    expect(spec.tracker.players[0]).toMatchObject({ name: 'Winner', components: 7 });
    expect(expectOk(await win.get('/api/player')).inventory.instances).toHaveLength(0);

    // Gameplay continues during the ritual.
    expectOk(await helper.post('/api/actions/gather', { raw: 'coal' }));
    await seasonTick(t.ctx);
    expect(expectOk(await win.get('/api/public/spectate')).season.status).toBe('ritual');
    clock.advance(gameConfig.season.ritualMinutes * MIN + 1000);
    expect(new Date(started.completesAt).getTime()).toBeLessThan(clock.now().getTime());
    expect((await runInvariants(t.ctx, s.id)).filter((r) => !r.ok)).toEqual([]);
    await seasonTick(t.ctx);

    const [old] = await t.handle.db.select().from(seasons).where(eq(seasons.id, s.id));
    expect(old!.status).toBe('ended');
    const hof = expectOk(await win.get('/api/public/hall-of-fame'));
    expect(hof.seasons[0]).toMatchObject({
      winnerName: 'Winner',
      relicName: s.definition.relic.name,
    });
    expect(hof.seasons[0].entries.map((e: any) => [e.name, e.kind])).toEqual(
      expect.arrayContaining([
        ['Winner', 'winner'],
        ['Helper', 'contributor'],
      ]),
    );
    const recap = expectOk(await win.get(`/api/public/seasons/${s.number}/recap`));
    expect(recap.timeline.map((m: any) => m.kind)).toEqual(
      expect.arrayContaining(['ritual_started', 'season_won']),
    );
    expect(recap.graph.recipes.length).toBeGreaterThan(0);
    expect(recap.bigTrades[0]).toMatchObject({ from_name: 'Helper', components: 1 });
    const cos = expectOk(await win.get('/api/cosmetics')).mine;
    expect(cos.find((c: any) => c.oneOfOne)).toBeTruthy();
    expect(expectOk(await helper.get('/api/cosmetics')).mine.map((c: any) => c.kind)).toEqual([
      'badge',
    ]);
    expect((await runInvariants(t.ctx, s.id)).filter((r) => !r.ok)).toEqual([]);

    // A new season was scheduled automatically with a new recipe graph.
    const cur = expectOk(await win.get('/api/season/current')).season;
    expect(cur.number).toBe(s.number + 1);
    expect(cur.status).toBe('registration');
    // The ended season is read-only: old players cannot act.
    expect((await helper.post('/api/actions/gather', { raw: 'coal' })).status).toBe(409);
    // New season goes live; the old one is archived; accounts and cosmetics persist.
    clock.advance(gameConfig.season.nextSeasonGapHours * 3_600_000 + 1000);
    await seasonTick(t.ctx);
    const [archived] = await t.handle.db.select().from(seasons).where(eq(seasons.id, s.id));
    expect(archived!.status).toBe('archived');
    await join(win, 'miner');
    const st = expectOk(await win.get('/api/player'));
    expect(st.inventory.instances).toHaveLength(0);
    expect(st.inventory.gold).toBe(gameConfig.economy.startingGold);
    expect(expectOk(await win.get('/api/cosmetics')).mine.length).toBe(2); // title + contributor badge
    const profile = expectOk(await win.get('/api/public/players/winner'));
    expect(profile.achievements[0]).toMatch(/relic_winner/);
  });
});

describe('clues, events and anti-stall', () => {
  it('publishes scheduled clues, reveals recipes, auto clues and anti-stall tiers', async () => {
    const s = await liveSeason(t);
    const admin = await makeUser(t, 'Admin', { admin: true });
    const p = await makeUser(t, 'Seeker');
    await join(p, 'miner');
    const hidden = s.definition.recipes.find((r) => r.role === 'smith' && r.tier === 2)!;
    const before = expectOk(await p.get('/api/recipes')).recipes.map((r: any) => r.output);
    expect(before).not.toContain(hidden.output);
    expectOk(
      await admin.post('/api/admin/clues', {
        title: 'A whisper',
        body: 'Smiths know things',
        revealsRecipe: hidden.output,
        publishAt: new Date(clock.now().getTime() + 60_000).toISOString(),
      }),
    );
    await seasonTick(t.ctx);
    expect(expectOk(await p.get('/api/feed')).clues.map((c: any) => c.title)).not.toContain(
      'A whisper',
    );
    clock.advance(2 * MIN);
    await seasonTick(t.ctx);
    expect(expectOk(await p.get('/api/feed')).clues.map((c: any) => c.title)).toContain(
      'A whisper',
    );
    expect(expectOk(await p.get('/api/recipes')).recipes.map((r: any) => r.output)).toContain(
      hidden.output,
    );

    // Fast-forward past the first anti-stall threshold.
    clock.advance(gameConfig.antiStall.dayThresholds[0]! * 86_400_000);
    await seasonTick(t.ctx);
    const [row] = await t.handle.db.select().from(seasons).where(eq(seasons.id, s.id));
    expect(row!.antiStallTier).toBe(1);
    const spec = expectOk(await p.get('/api/public/spectate'));
    expect(spec.milestones.map((m: any) => m.kind)).toContain('anti_stall');
    expect(spec.clues.length).toBeGreaterThanOrEqual(1 + gameConfig.antiStall.cluesPerTier);
  });

  it('explorers see events early and can buy private hints', async () => {
    const s = await liveSeason(t);
    const admin = await makeUser(t, 'Admin2', { admin: true });
    const ex = await makeUser(t, 'Scout');
    const mi = await makeUser(t, 'Digger');
    await join(ex, 'explorer');
    await join(mi, 'miner');
    expectOk(await admin.post('/api/admin/events', { kind: 'rare_rush' }));
    expect(expectOk(await ex.get('/api/feed')).events[0].earlyIntel).toBe(true);
    expect(expectOk(await mi.get('/api/feed')).events).toHaveLength(0);
    expect(expectOk(await mi.get('/api/public/spectate')).events).toHaveLength(0);
    const hint = expectOk(await ex.post('/api/clues/hint'));
    expect(hint.body).toMatch(/can make/);
    expect((await ex.post('/api/clues/hint')).status).toBe(409);
    expect((await mi.post('/api/clues/hint')).status).toBe(403);
    // Hints are private.
    const exClues = expectOk(await ex.get('/api/feed')).clues;
    expect(exClues.some((c: any) => c.private)).toBe(true);
    expect(expectOk(await mi.get('/api/feed')).clues.some((c: any) => c.private)).toBe(false);
    void s;
  });
});

describe('admin season tools and security', () => {
  it('admins create mini-seasons, view the graph, pause and resume; players cannot', async () => {
    const admin = await makeUser(t, 'Boss', { admin: true });
    const pl = await makeUser(t, 'Pleb');
    const created = expectOk(
      await admin.post('/api/admin/seasons', {
        startsAt: new Date(clock.now().getTime() - 1000).toISOString(),
        timeMultiplier: 24,
        isMini: true,
      }),
    );
    expect(created.status).toBe('live');
    expect(
      (await admin.post('/api/admin/seasons', { startsAt: new Date().toISOString() })).status,
    ).toBe(409);
    expect((await pl.get(`/api/admin/seasons/${created.id}/graph`)).status).toBe(403);
    const graph = expectOk(await admin.get(`/api/admin/seasons/${created.id}/graph`));
    expect(graph.difficulty.totalRawCost).toBeGreaterThan(0);
    expect(JSON.stringify(expectOk(await pl.get('/api/season/current')))).not.toContain(
      graph.definition.seed,
    );
    // Mini-season: gather finishes 24x faster.
    await join(pl, 'miner');
    expectOk(await pl.post('/api/actions/gather', { raw: 'stone' }));
    clock.advance((gameConfig.actions.gather.durationMinutes * MIN) / 24 + 1000);
    expect(expectOk(await pl.get('/api/player')).actions.pending).toHaveLength(0);
    expectOk(await admin.post(`/api/admin/seasons/${created.id}/pause`, { reason: 'maintenance' }));
    expect((await pl.post('/api/actions/gather', { raw: 'stone' })).status).toBe(409);
    expectOk(await admin.post(`/api/admin/seasons/${created.id}/resume`));
    expectOk(await pl.post('/api/actions/gather', { raw: 'stone' }));
    const m = expectOk(await admin.get('/api/admin/metrics'));
    expect(m.players).toBe(1);
    const sim = expectOk(await admin.post('/api/admin/simulate', { players: 8, maxDays: 2 }));
    expect(sim.players).toBe(8);
  });

  it('rejects mutations without the CSRF header, and missing idempotency keys', async () => {
    await liveSeason(t);
    const c = await makeUser(t, 'Csrf');
    const noCsrf = await t.app.inject({
      method: 'POST',
      url: '/api/season/join',
      headers: { cookie: c.cookie, 'idempotency-key': 'k-12345678' },
      payload: { role: 'miner' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/season/join',
      headers: { cookie: c.cookie, 'x-csrf-token': 'wrong', 'idempotency-key': 'k-12345678' },
      payload: { role: 'miner' },
    });
    expect(wrong.statusCode).toBe(403);
    const noKey = await t.app.inject({
      method: 'POST',
      url: '/api/season/join',
      headers: { cookie: c.cookie, 'x-csrf-token': c.csrf },
      payload: { role: 'miner' },
    });
    expect(noKey.statusCode).toBe(400);
  });

  it('share images and OG meta render', async () => {
    await liveSeason(t);
    const png = await t.app.inject({ method: 'GET', url: '/api/public/og/season.png' });
    expect(png.statusCode).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.rawPayload.subarray(1, 4).toString()).toBe('PNG');
  });
});
