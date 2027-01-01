import { expect, test } from '@playwright/test';

test('the site opens in Bulgarian and says how a garden comes in while it has none', async ({
  page,
}) => {
  await page.route('**/api/garden', (route) =>
    route.fulfill({ status: 404, json: { error: 'no_garden' } }),
  );
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Градина', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  await expect(page.getByText('Тук още няма градина.')).toBeVisible();
  await expect(
    page.getByText('Внася се с командата npm run garden -- import <файл>.'),
  ).toBeVisible();
});
