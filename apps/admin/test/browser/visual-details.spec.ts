import { test, expect } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  portalFixture,
  login,
} from '../../../../packages/portal/test/browser-fixtures';

for (const width of [1536, 390]) {
  test(`user IDs and verification labels remain separate at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await portalFixture(page, 'Admin');
    await login(page);
    if (width < 680)
      await page.getByRole('button', { name: 'فتح القائمة' }).click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'المستخدمون', exact: true })
      .click();
    await expect(
      page.getByRole('columnheader', { name: 'الرقم' }),
    ).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'الدور' })).toHaveCount(
      0,
    );
    await expect(page.getByLabel('نوع الحساب', { exact: true })).toHaveCount(0);
    await expect(page.getByText('مالك المطعم', { exact: true })).toHaveCount(0);
    const row = page.getByRole('row').filter({
      has: page.getByRole('cell', { name: 'عميل أكيلة', exact: true }),
    });
    await expect(row.getByRole('cell').nth(0)).toHaveText('#4');
    await expect(row.getByRole('cell').nth(1)).toHaveText('عميل أكيلة');
    await expect(
      row.getByRole('img', { name: 'بريد غير موثّق', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'بريد موثّق', exact: true }).first(),
    ).toBeVisible();
    const geometry = await row.locator('.email-cell').evaluate((cell) => {
      const email = cell.querySelector('bdi')!.getBoundingClientRect();
      const badge = cell
        .querySelector('.email-verification')!
        .getBoundingClientRect();
      return { gap: email.left - badge.right, height: badge.height };
    });
    expect(geometry.gap).toBeGreaterThanOrEqual(7);
    expect(geometry.height).toBeGreaterThan(20);
    expect(await row.locator('.email-verification').textContent()).toBe('');
    const button = row.getByRole('button', { name: 'عرض الحساب' });
    const border = await button.evaluate((element) => ({
      radius: getComputedStyle(element).borderRadius,
      color: getComputedStyle(element).borderColor,
    }));
    await expect(row.locator('.email-verification')).toHaveCSS(
      'border-radius',
      border.radius,
    );
    await expect(row.locator('.email-verification')).toHaveCSS(
      'border-color',
      border.color,
    );
    const select = page.getByLabel('نشاط الحساب', { exact: true });
    await expect(select).toHaveAttribute('role', 'combobox');
    await expect(select.locator('.cs-chevron')).toBeVisible();
    await select.click();
    await expect(
      page.getByRole('listbox', { name: 'نشاط الحساب' }),
    ).toBeVisible();
    await page.screenshot({
      path: join(tmpdir(), `akeela-admin-user-details-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await Promise.all([
      page.waitForRequest((request) => {
        const u = new URL(request.url());
        return (
          u.searchParams.get('role') === 'Customer' &&
          u.searchParams.get('is_active') === 'true'
        );
      }),
      page.locator('[role="option"][data-value="true"]').click(),
    ]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    expect(errors).toEqual([]);
  });
}
