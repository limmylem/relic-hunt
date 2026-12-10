import { expect, test, type Browser, type Page } from '@playwright/test';

async function signUp(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await page.getByTestId('dev-link').click();
  await expect(page).toHaveURL(/\/play$/);
  return page;
}

async function joinAs(page: Page, roleName: string) {
  await page.getByText(roleName, { exact: true }).click();
  await page.getByRole('button', { name: 'Join the season' }).click();
  await expect(page.getByRole('heading', { name: 'Action queue' })).toBeVisible();
}

async function displayName(page: Page): Promise<string> {
  const me = await page.request.get('/api/me');
  return (await me.json()).user.displayName;
}

test('spectator page works without login', async ({ page }) => {
  await page.goto('/watch');
  await expect(page.getByRole('heading', { name: 'The race' })).toBeVisible();
});

test('sign up, join, gather, craft view and trade', async ({ browser }) => {
  const miner = await signUp(browser, 'miner-e2e@example.com');
  await joinAs(miner, 'Miner');

  // Gather: 5 game-minutes at 300x is one real second.
  await miner.getByRole('button', { name: /^Iron Ore/ }).click();
  await expect(miner.getByText('Gathering started')).toBeVisible();
  await expect
    .poll(
      async () => {
        const res = await miner.request.get('/api/player');
        const body = await res.json();
        return (
          body.inventory.stacks.find((s: { itemKey: string }) => s.itemKey === 'iron_ore')?.qty ?? 0
        );
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);

  await miner.goto('/inventory');
  await expect(miner.getByRole('cell', { name: /Iron Ore/ })).toBeVisible();

  // Craft page lists recipes for the role (inputs from other roles mean trading first).
  await miner.goto('/craft');
  await expect(miner.getByRole('heading', { name: 'Workshop' })).toBeVisible();

  // Trade: the miner offers iron ore to an explorer, who accepts.
  const explorer = await signUp(browser, 'explorer-e2e@example.com');
  await joinAs(explorer, 'Explorer');
  const explorerName = await displayName(explorer);

  await miner.goto('/trades');
  await miner.getByLabel('Player name').first().fill(explorerName);
  await miner.getByLabel('You give: item').selectOption({
    label: await miner
      .getByLabel('You give: item')
      .locator('option', { hasText: 'Iron Ore' })
      .first()
      .innerText(),
  });
  await miner.getByLabel('You give: quantity').fill('1');
  await miner.getByRole('button', { name: 'Add' }).first().click();
  await miner.getByRole('button', { name: 'Review offer' }).click();
  await miner.getByRole('button', { name: 'Send offer' }).click();
  await expect(miner.getByText(/Offer sent/)).toBeVisible();

  await explorer.goto('/trades');
  explorer.once('dialog', (d) => void d.accept());
  await explorer.getByRole('button', { name: 'Accept' }).click();
  await expect
    .poll(async () => {
      const body = await (await explorer.request.get('/api/player')).json();
      return (
        body.inventory.stacks.find((s: { itemKey: string }) => s.itemKey === 'iron_ore')?.qty ?? 0
      );
    })
    .toBe(1);
});

test('every page renders without a script error', async ({ browser }) => {
  const page = await signUp(browser, 'pages-e2e@example.com');
  await joinAs(page, 'Smith');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  const paths = [
    '/play',
    '/craft',
    '/inventory',
    '/market',
    '/market/coal',
    '/trades',
    '/guild',
    '/chat',
    '/chat?channel=guild',
    '/feed',
    '/world',
    '/settings',
    '/watch',
    '/hall-of-fame',
    '/terms',
    '/privacy',
  ];
  for (const p of paths) {
    await page.goto(p);
    await expect(page.locator('main h1').first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});
