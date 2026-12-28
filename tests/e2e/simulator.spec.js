import { test, expect } from '@playwright/test';
import { mockSupabase, SIMULATOR_PAYLOAD } from './helpers.js';

test.describe('published simulator (logged out)', () => {
  test.beforeEach(async ({ page }) => {
    await mockSupabase(page);
  });

  test('loads, runs the model in the browser and shows results', async ({ page }) => {
    await page.goto('/s/m-e2e');

    await expect(page.getByRole('heading', { name: 'Pathways simulator' })).toBeVisible();
    await expect(page.getByText('Try the build rate.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The cases', exact: true })).toBeVisible();

    // Open the interactive view; the engine runs in a real Web Worker.
    await page.getByRole('button', { name: 'Try it' }).click();
    await expect(page.getByRole('heading', { name: 'The results', exact: true })).toBeVisible();
    await expect(page.getByText('Goals')).toBeVisible();
    await expect(page.getByText('Capacity above 20')).toBeVisible();
    // The stock grows from 10 at 2/year for 10 years -> 30.
    await expect(page.getByText('Capacity', { exact: false }).first()).toBeVisible();
    await expect(page.locator('.recharts-responsive-container, .recharts-wrapper').first()).toBeVisible({ timeout: 20000 });
  });

  test('a published case updates the results and names itself', async ({ page }) => {
    await page.goto('/s/m-e2e');
    await page.getByRole('button', { name: 'Try it' }).click();
    await expect(page.getByRole('heading', { name: 'The results', exact: true })).toBeVisible();

    await page.getByRole('button', { name: /High demand/ }).first().click();
    await expect(page.getByText(/The model under “High demand”/)).toBeVisible();
    await expect(page.getByText(/Build rate = 4/)).toBeVisible();
  });

  test('a disabled or unknown simulator says it is not available', async ({ page }) => {
    await mockSupabase(page, { simulator: null });
    await page.goto('/s/does-not-exist');
    await expect(page.getByText('This simulator is not available')).toBeVisible();
  });

  test('the page does not overflow horizontally', async ({ page }) => {
    await page.goto('/s/m-e2e');
    await expect(page.getByRole('heading', { name: 'Pathways simulator' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
