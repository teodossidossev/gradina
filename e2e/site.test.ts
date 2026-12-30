import { expect, test } from '@playwright/test';

test('the site opens in Bulgarian', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Градина' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
});
