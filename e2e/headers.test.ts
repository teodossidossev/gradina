import { expect, test } from '@playwright/test';

test('the site applies its own stylesheet under the policy of its headers', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });

  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("default-src 'self'");
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // The build writes the most needed rules into the page itself. Without them only the stylesheet,
  // which the page switches on by itself, can take away the margin that the browser gives to a page.
  await page.evaluate(() => document.querySelectorAll('style').forEach((style) => style.remove()));
  await expect(page.locator('body')).toHaveCSS('margin-top', '0px');
  expect(violations).toEqual([]);
});
