import { test, expect } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  portalFixture,
  login,
} from '../../../../packages/portal/test/browser-fixtures';

for (const width of [1536, 390]) {
  test(`order pane enters from left and restores focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 950 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await portalFixture(page, 'Admin');
    await login(page);
    if (width < 680)
      await page
        .getByRole('button', { name: 'فتح القائمة', exact: true })
        .click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'الطلبات', exact: true })
      .click();
    const trigger = page.getByRole('button', { name: 'عرض التفاصيل' }).first();
    await trigger.click();
    const pane = page.getByRole('complementary', {
      name: 'تفاصيل الطلب',
      exact: true,
    });
    await expect(pane).toHaveCSS('animation-name', 'admin-detail-enter');
    await expect(
      pane.getByRole('button', { name: 'إغلاق تفاصيل الطلب' }),
    ).toBeFocused();
    await expect(pane).toContainText('وجبة دجاج مشوي');
    await expect(
      pane.getByRole('button', { name: 'إغلاق تفاصيل الطلب' }),
    ).toBeInViewport();
    await page.screenshot({
      path: join(tmpdir(), `akeela-polish-admin-orders-${width}.png`),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await trigger.click();
    await expect(pane).toHaveCSS('animation-name', 'none');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    expect(errors).toEqual([]);
  });
}

test('activity colors remain explicit and account pane has no accent top border', async ({
  page,
}) => {
  await portalFixture(page, 'Admin');
  await page.route('**/api/v1/admin/users?*', async (route) =>
    route.fulfill({
      json: {
        success: true,
        message: 'Records returned.',
        data: [true, false].map((active, i) => ({
          user_id: String(i + 4),
          full_name: i ? 'عمر حسن' : 'أحمد علي',
          email: `owner${i}@example.com`,
          phone: '+12025550101',
          role: 'Customer',
          is_active: active,
          email_verified_at: null,
          profile: null,
        })),
        meta: { page: 1, per_page: 10, total: 2, last_page: 1 },
      },
    }),
  );
  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المستخدمون', exact: true })
    .click();
  await expect(
    page.locator('td .activity-badge[data-active="true"]'),
  ).toHaveCSS('color', 'rgb(18, 110, 69)');
  await expect(
    page.locator('td .activity-badge[data-active="false"]'),
  ).toHaveCSS('color', 'rgb(163, 39, 54)');
  await page.screenshot({
    path: join(tmpdir(), 'akeela-polish-admin-users.png'),
    animations: 'disabled',
  });
  await page
    .getByRole('button', { name: 'عرض الحساب', exact: true })
    .first()
    .click();
  await expect(page.locator('.admin-detail-sheet')).toHaveCSS(
    'border-top-width',
    '1px',
  );
});

test('admin auth centers the login card without a side hero panel', async ({
  page,
}) => {
  await portalFixture(page, 'Admin');
  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto('/');
  await expect(page.locator('.auth-identity')).toHaveCount(0);
  const logo = page.locator('.auth-brand-logo');
  await expect(logo).toBeVisible();
  await expect
    .poll(() =>
      logo.evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      ),
    )
    .toBe(true);
  const card = page.locator('.auth-card');
  await expect(card).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  expect(cardBox.width).toBeLessThanOrEqual(442);
  expect(cardBox.width).toBeGreaterThanOrEqual(400);
  expect(Math.abs(cardBox.x + cardBox.width / 2 - 1536 / 2)).toBeLessThan(2);
  await page.screenshot({
    path: join(tmpdir(), 'akeela-polish-admin-login.png'),
    animations: 'disabled',
  });
});

test('order status cards and badges show custom tooltips without native title or overflow', async ({
  page,
}) => {
  await portalFixture(page, 'Admin');
  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();

  const cards = page.locator('.metrics .metric[data-tooltip]');
  await expect(cards).toHaveCount(7);
  await expect(cards.first()).toHaveAttribute('data-status', 'Pending');
  await expect(cards.first()).toHaveAttribute(
    'data-tooltip',
    /قبوله من المطعم/,
  );

  const nativeTitledCards = await page
    .locator('.metrics .metric[title]')
    .count();
  expect(nativeTitledCards).toBe(0);

  const badges = page.locator('tbody .badge[data-tooltip]');
  await expect(badges.first()).toBeVisible();
  expect(await page.locator('tbody .badge[title]').count()).toBe(0);

  for (const width of [1536, 390]) {
    await page.setViewportSize({ width, height: 950 });
    for (const index of [0, 3, 6]) {
      const card = cards.nth(index);
      await card.hover();
      await expect
        .poll(() =>
          card.evaluate((el) => getComputedStyle(el, '::after').opacity),
        )
        .toBe('1');
      if (index === 0) {
        await page.screenshot({
          path: join(tmpdir(), `akeela-polish-admin-card-tooltip-${width}.png`),
        });
      }
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
    }
  }
});
