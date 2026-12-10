import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gameConfig } from '@relic/shared';
import { runInvariants } from '../src/modules/integrity/checker';
import { maskProfanity } from '../src/modules/chat/filter';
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

describe('guilds', () => {
  it('create, invite, join, vault with permissions and audit log, combined progress', async () => {
    const s = await liveSeason(t);
    const lead = await makeUser(t, 'Lead');
    const mem = await makeUser(t, 'Mem');
    const pl = await join(lead, 'miner');
    const pm = await join(mem, 'smith');
    expectOk(await lead.post('/api/guilds', { name: 'Stone Circle', tag: 'SC' }));
    expect((await mem.post('/api/guilds', { name: 'stone circle', tag: 'XX' })).status).toBe(409);
    const inv = expectOk(await lead.post('/api/guilds/invite', { playerName: 'Mem' }));
    expect(expectOk(await mem.get('/api/guilds')).invites).toHaveLength(1);
    expectOk(await mem.post(`/api/guilds/invites/${inv.inviteId}/accept`));

    await grantItems(t, s.id, pm, [{ item: 'coal', qty: 50 }]);
    const comp = s.definition.relic.components[0]!;
    const inst = await grantInstance(t, s.id, pl, comp);
    expectOk(await mem.post('/api/guilds/vault/deposit', { line: { itemKey: 'coal', qty: 40 } }));
    expectOk(await lead.post('/api/guilds/vault/deposit', { line: { instanceId: inst } }));
    // Members are capped; officers are not.
    expect(
      (
        await mem.post('/api/guilds/vault/withdraw', {
          line: { itemKey: 'coal', qty: gameConfig.guilds.memberDailyWithdrawUnits + 1 },
        })
      ).status,
    ).toBe(403);
    expectOk(await mem.post('/api/guilds/vault/withdraw', { line: { itemKey: 'coal', qty: 5 } }));
    expect(
      (await mem.post('/api/guilds/vault/withdraw', { line: { itemKey: 'gold', qty: 1 } })).status,
    ).toBe(403);
    expectOk(await lead.post('/api/guilds/vault/withdraw', { line: { itemKey: 'coal', qty: 30 } }));
    const view = expectOk(await lead.get('/api/guilds')).mine;
    expect(view.members).toHaveLength(2);
    expect(view.vault.instances).toHaveLength(1);
    expect(view.progress).toEqual([comp]);
    expect(view.auditLog.length).toBe(4);
    // Tracker counts the guild vault.
    const tr = expectOk(await lead.get('/api/public/tracker'));
    expect(tr.guilds[0]).toMatchObject({ name: 'Stone Circle', components: 1 });
    // Ranks: members cannot kick; leader promotes; last member out takes the vault.
    expect((await mem.post('/api/guilds/kick', { playerId: pl })).status).toBe(403);
    expectOk(await lead.post('/api/guilds/rank', { playerId: pm, rank: 'officer' }));
    expectOk(await lead.post('/api/guilds/leave'));
    expect(expectOk(await mem.get('/api/guilds')).mine.members[0].rank).toBe('leader');
    expectOk(await mem.post('/api/guilds/leave'));
    const memInv = expectOk(await mem.get('/api/player')).inventory;
    expect(memInv.instances.map((i: any) => i.id)).toContain(inst);
    expect((await runInvariants(t.ctx, s.id)).filter((r) => !r.ok)).toEqual([]);
  });
});

describe('chat and moderation', () => {
  it('posts, filters profanity, rate limits, reports and mutes', async () => {
    await liveSeason(t);
    const a = await makeUser(t, 'Talker');
    const b = await makeUser(t, 'Lis');
    const admin = await makeUser(t, 'Mod', { admin: true });
    const msg = expectOk(
      await a.post('/api/chat', { channel: 'global', body: 'well shit happens' }),
    );
    expect(msg.body).toBe('well **** happens');
    for (let i = 0; i < gameConfig.chat.rateLimit.max - 1; i++)
      expectOk(await a.post('/api/chat', { channel: 'global', body: `hi ${i}` }));
    expect((await a.post('/api/chat', { channel: 'global', body: 'too fast' })).status).toBe(429);
    expect((await a.post('/api/chat', { channel: 'guild', body: 'no guild' })).status).toBe(403);
    expectOk(await b.post('/api/reports', { messageId: msg.id, reason: 'rude' }));
    const reports = expectOk(await admin.get('/api/admin/reports')).reports;
    expect(reports[0]).toMatchObject({ targetName: 'Talker' });
    expect((await b.get('/api/admin/reports')).status).toBe(403);
    expectOk(await admin.post(`/api/admin/users/${a.userId}/mute`, { minutes: 60 }));
    expectOk(
      await admin.post(`/api/admin/reports/${reports[0].id}/resolve`, {
        resolution: 'muted 1h',
        hideMessage: true,
      }),
    );
    const hist = expectOk(await b.get('/api/chat?channel=global')).messages;
    expect(hist.find((m: any) => m.id === msg.id)).toBeUndefined();
    const audit = expectOk(await admin.get('/api/admin/audit')).entries;
    expect(audit.map((e: any) => e.action)).toEqual(
      expect.arrayContaining(['user.mute', 'report.resolve']),
    );
  });

  it('banned users lose their sessions; frozen users cannot trade', async () => {
    const s = await liveSeason(t);
    const a = await makeUser(t, 'Baddie');
    const b = await makeUser(t, 'Other');
    const admin = await makeUser(t, 'Mod2', { admin: true });
    const pa = await join(a, 'miner');
    await join(b, 'smith');
    await grantItems(t, s.id, pa, [{ item: 'stone', qty: 5 }]);
    expectOk(await admin.post(`/api/admin/users/${a.userId}/freeze`, { frozen: true }));
    expect(
      (
        await a.post('/api/trades', {
          toPlayerName: 'Other',
          offer: [{ itemKey: 'stone', qty: 1 }],
          request: [],
        })
      ).status,
    ).toBe(403);
    expectOk(await admin.post(`/api/admin/users/${a.userId}/ban`, {}));
    expect((await a.get('/api/player')).status).toBe(401);
    const ledger = expectOk(await admin.get(`/api/admin/ledger?playerId=${pa}`));
    expect(ledger.entries.length).toBeGreaterThan(0);
  });

  it('masks profanity with repeats and suffixes but not inside other words', () => {
    expect(maskProfanity('fuuuck off')).toBe('****** off');
    expect(maskProfanity('Scunthorpe is fine')).toBe('Scunthorpe is fine');
  });
});
