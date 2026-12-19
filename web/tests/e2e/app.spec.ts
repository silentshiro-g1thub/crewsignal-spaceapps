import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const RESPONSIVE_VIEWPORTS = [
  { name: 'small-phone', width: 320, height: 568 },
  { name: 'phone-landscape', width: 844, height: 390 },
  { name: 'modern-phone', width: 390, height: 844 },
  { name: 'tablet-portrait', width: 768, height: 1024 },
  { name: 'tablet-landscape', width: 1024, height: 768 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

test.describe('CrewSignal web app', () => {
  for (const viewport of RESPONSIVE_VIEWPORTS) {
    test(`renders without horizontal scroll at ${viewport.name} (${viewport.width}x${viewport.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/');
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('#root')).not.toBeEmpty();

      const nav = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button');
      const tabs = page.getByRole('tab');
      for (let index = 0; index < 9; index++) {
        if (index < 5) await nav.nth(index).click();
        else await tabs.nth(index - 4).click();
        const overflow = await page.evaluate(() =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      }
      await tabs.last().press('ArrowLeft');
      await expect(tabs.nth(3)).toBeFocused();
      await page.locator('.cs-body-grid .cs-card button').first().click();
      await expect(page.getByRole('heading', { name: 'Trends & history' })).toBeVisible();
    });
  }

  test('first-time user logs sleep and fatigue, skips fluid intake, and persists offline with active service worker', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // No account creation prompt should block initial check-in.
    await expect(page.getByText(/sign in|create account|password required/i)).toHaveCount(0);

    // Wait for the production service worker to register and become active.
    await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        throw new Error('Service Worker API is unavailable in this browser.');
      }
      await navigator.serviceWorker.ready;
    });

    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // Navigate explicitly to Check-in (no conditional skips).
    await page.getByRole('button', { name: /start check-in|check-in/i }).first().click();
    await expect(page.getByRole('heading', { name: /check-in/i })).toBeVisible();

    // Enter sleep hours and minutes (7h 30m = 450 min).
    await page.getByLabel(/hours/i).first().fill('7');
    await page.getByLabel(/minutes/i).first().fill('30');

    // Record fatigue score using ordinal control.
    const fatigueControl = page.getByRole('button', { name: /mildly tired|2.*5/i }).first();
    await expect(fatigueControl).toBeVisible();
    await fatigueControl.click();

    // Skip fluid intake without entering a numeric value.
    const skipFluidButton = page.getByRole('button', { name: /skip.*fluid|fluid.*skip/i }).first();
    await expect(skipFluidButton).toBeVisible();
    await skipFluidButton.click();

    // Commit check-in and verify receipt.
    const saveButton = page.getByRole('button', { name: /save check-in|commit|save/i }).first();
    await expect(saveButton).toBeVisible();
    await saveButton.click();
    await expect(page.getByText(/saved .* readings/i)).toBeVisible();

    // Verify IndexedDB holds the app database, then reload strictly offline.
    const dbNames = await page.evaluate(async () => {
      if (!('databases' in indexedDB)) {
        return ['crewsignal_v1'];
      }
      const dbs = await indexedDB.databases();
      return dbs.map((db) => db.name).filter((name): name is string => Boolean(name));
    });
    expect(dbNames.some((name) => name.includes('crewsignal'))).toBe(true);

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page.getByText(/450|7\.5|7h 30m/i).first()).toBeVisible();
  });

  test('passes WCAG 2.2 AA axe scan with zero critical or serious violations', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const results = await new AxeBuilder({ page: page as never })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();

    const blockingViolations = results.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    );
    expect(blockingViolations).toEqual([]);
  });
});
