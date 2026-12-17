import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  portalFixture,
  login,
} from '../../../../packages/portal/test/browser-fixtures';
test('admin reviews, fails an order, receives realtime updates and restores the session after reload', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const fixture = await portalFixture(page, 'Admin');
  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();
  await page.getByRole('button', { name: 'عرض التفاصيل' }).first().click();
  await expect(page.getByText('وجبة دجاج مشوي × 2')).toBeVisible();
  await expect(page.locator('.detail-panel')).toContainText('سعر الوحدة:');
  await expect(page.locator('.detail-panel')).toContainText('آخر تحديث:');
  await expect(page.locator('.detail-panel')).toContainText('معرّف العميل');
  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-desktop.png'),
    fullPage: true,
  });
  await page
    .getByRole('button', { name: 'تسجيل تعثّر الطلب', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'تأكيد', exact: true })
    .click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.locator('.detail-status')).toContainText('متعثر');
  expect(
    fixture.calls.some(
      (call) =>
        call.path === '/admin/orders/1248/fail' && call.method === 'POST',
    ),
  ).toBeTruthy();
  fixture.orders[0]!.status = 'Delivered';
  fixture.notify();
  await expect(page.locator('.detail-status')).toContainText('تم التسليم');
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المطاعم', exact: true })
    .click();
  await page.getByRole('button', { name: 'مراجعة المطعم' }).click();
  await page.getByRole('button', { name: 'تفعيل المطعم', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'تأكيد', exact: true })
    .click();
  await expect
    .poll(
      () =>
        fixture.calls.filter(
          (call) => call.path === '/admin/restaurants/7/activation',
        ).length,
    )
    .toBe(1);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المستخدمون', exact: true })
    .click();
  await page.getByRole('button', { name: 'عرض الحساب' }).last().click();
  await expect(
    page.getByRole('button', { name: 'تعطيل الحساب' }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'المستخدمون', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  expect(errors).toEqual([]);
});
test('compact mobile navigation, failed requests, and keyboard confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await portalFixture(page, 'Admin');
  await login(page);
  await expect(page.getByRole('navigation')).not.toBeVisible();
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page.locator('.sidebar').getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  await expect(
    page.locator('.sidebar').getByRole('button', { name: 'إغلاق القائمة' }),
  ).toBeFocused();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'إدارة الطلبات' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'عرض التفاصيل' }).first().click();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-mobile.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page
    .getByRole('button', { name: 'تسجيل تعثّر الطلب', exact: true })
    .click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.route('**/api/v1/admin/orders?*', (route) =>
    route.fulfill({
      status: 503,
      json: {
        success: false,
        error: { code: 'UNAVAILABLE' },
        message: 'الخدمة غير متاحة مؤقتًا',
      },
    }),
  );
  await page.getByLabel('حالة الطلب').click();
  await page.locator('[role="option"][data-value="Delivered"]').click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'إعادة المحاولة' }).first(),
  ).toBeVisible();
});
test('large restaurant images stay contained and account details include the role profile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/test-restaurant.png', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#146044"/></svg>',
    }),
  );
  await portalFixture(
    page,
    'Admin',
    'http://127.0.0.1:5174/test-restaurant.png',
  );
  await login(page);
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المطاعم', exact: true })
    .click();
  await page.getByRole('button', { name: 'مراجعة المطعم' }).click();
  await expect(
    page.getByRole('img', { name: 'مطعم بيت الشواية' }),
  ).toBeVisible();
  expect(
    (await page.getByRole('img', { name: 'مطعم بيت الشواية' }).boundingBox())!
      .width,
    // A translated pane can produce subpixel DOMQuad rounding during its entry.
  ).toBeLessThanOrEqual(180.01);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المستخدمون', exact: true })
    .click();
  await expect(page.getByText('مالك المطعم', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'عرض الحساب' }).first().click();
  const profile = page.getByRole('region', { name: 'بيانات الملف' });
  await expect(profile).toBeVisible();
});

test('restaurants table displays email and masked password with eye reveal and copy controls', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await portalFixture(page, 'Admin');
  await page.addInitScript(() => {
    const writes: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = writes;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text);
        },
      },
    });
  });

  for (const width of [1536, 390]) {
    await page.setViewportSize({ width, height: 960 });
    if (width === 1536) {
      await login(page);
    } else {
      await page.getByRole('button', { name: 'فتح القائمة' }).click();
    }
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'المطاعم', exact: true })
      .click();

    await expect(
      page.getByRole('columnheader', { name: 'البريد الإلكتروني' }),
    ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'كلمة المرور' }),
    ).toBeVisible();

    const row = page.locator('tbody tr').first();
    await expect(row).toContainText('grill-owner@example.com');
    await expect(row).toContainText('••••••••');
    await expect(row).not.toContainText('RestSecret_2026');

    const revealBtn = row.getByRole('button', {
      name: 'إظهار كلمة مرور مطعم بيت الشواية',
    });
    await revealBtn.click();
    await expect(row).toContainText('RestSecret_2026');

    await page.screenshot({
      path: join(tmpdir(), `akeela-admin-restaurants-creds-${width}.png`),
      animations: 'disabled',
    });

    const copyPassBtn = row.getByRole('button', {
      name: 'نسخ كلمة مرور مطعم بيت الشواية',
    });
    await copyPassBtn.click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __copied: string[] }).__copied,
        ),
      )
      .toContain('RestSecret_2026');

    const hideBtn = row.getByRole('button', {
      name: 'إخفاء كلمة مرور مطعم بيت الشواية',
    });
    await hideBtn.click();
    await expect(row).toContainText('••••••••');
    await expect(row).not.toContainText('RestSecret_2026');

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('admin orders page shows restaurant name, searches by order ID, and sorts by date or order ID', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await portalFixture(page, 'Admin');
  await page.setViewportSize({ width: 1536, height: 960 });
  await login(page);

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();

  // Restaurant column displays restaurant name instead of "مطعم #7"
  const firstRow = page.locator('tbody tr').first();
  await expect(firstRow).toContainText('#1248');
  await expect(firstRow).toContainText('مطعم بيت الشواية');
  await expect(firstRow).not.toContainText('مطعم #7');

  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-orders-toolbar-1536.png'),
    animations: 'disabled',
  });

  // Sort by oldest date
  await page.getByLabel('ترتيب حسب', { exact: true }).click();
  await Promise.all([
    page.waitForRequest(
      (req) => new URL(req.url()).searchParams.get('sort') === 'oldest',
    ),
    page.locator('[role="option"][data-value="oldest"]').click(),
  ]);
  await expect(page.locator('tbody tr').first()).toContainText('#1243');

  // Sort by order ID descending
  await page.getByLabel('ترتيب حسب', { exact: true }).click();
  await Promise.all([
    page.waitForRequest(
      (req) => new URL(req.url()).searchParams.get('sort') === 'order_id_desc',
    ),
    page.locator('[role="option"][data-value="order_id_desc"]').click(),
  ]);
  await expect(page.locator('tbody tr').first()).toContainText('#1248');

  // Search by order ID (including '#' prefix)
  const searchInput = page.getByLabel('بحث برقم الطلب', { exact: true });
  await Promise.all([
    page.waitForRequest(
      (req) => new URL(req.url()).searchParams.get('order_id') === '1246',
    ),
    searchInput.fill('#1246'),
  ]);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('#1246');

  // Clear search restores full list
  await page.getByRole('button', { name: 'مسح بحث رقم الطلب' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(6);

  // Mobile layout check
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-orders-toolbar-390.png'),
    animations: 'disabled',
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('admin pagination renders arrows, numbered page buttons, ellipsis, and direct page navigation', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await portalFixture(page, 'Admin');
  await page.route('**/api/v1/admin/orders?*', async (route) => {
    const url = new URL(route.request().url());
    const p = Number(url.searchParams.get('page') || '1');
    const perPage = Number(url.searchParams.get('per_page') || '10');
    const total = 85;
    const lastPage = Math.ceil(total / perPage);
    await route.fulfill({
      json: {
        success: true,
        message: 'Records returned.',
        data: [
          {
            order_id: String(2000 - p),
            rest_id: '7',
            rest_title: 'مطعم بيت الشواية',
            company_id: '3',
            driver_id: '11',
            status: 'Delivered',
            total_price: '240.00',
            created_at: '2026-11-18T12:30:00+02:00',
            updated_at: '2026-11-18T12:30:00+02:00',
          },
        ],
        meta: { page: p, per_page: perPage, total, last_page: lastPage },
      },
    });
  });

  await page.setViewportSize({ width: 1536, height: 960 });
  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();

  const pager = page.getByRole('region', { name: 'ترقيم الصفحات' });
  await expect(pager).toBeVisible();
  await expect(pager).toContainText('1–10');
  await expect(pager).toContainText('85');
  await expect(
    pager.getByRole('button', { name: 'صفحة 1', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    pager.getByRole('button', { name: 'صفحة 9', exact: true }),
  ).toBeVisible();
  await expect(pager.locator('.pager-ellipsis')).toHaveCount(1);

  await pager.getByRole('button', { name: 'صفحة 4', exact: true }).click();
  await expect(
    pager.getByRole('button', { name: 'صفحة 4', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(pager).toContainText('31–40');
  await expect(pager.locator('.pager-ellipsis')).toHaveCount(2);

  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-smart-pager-1536.png'),
    animations: 'disabled',
  });

  await pager
    .getByRole('button', { name: 'الصفحة التالية', exact: true })
    .click();
  await expect(
    pager.getByRole('button', { name: 'صفحة 5', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  expect(errors).toEqual([]);
});
test('admin executive analytics dashboard supports time ranges, chart toggles, leaderboards and mobile layout', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1536, height: 960 });
  const fixture = await portalFixture(page, 'Admin');
  await login(page);

  await expect(
    page.getByRole('heading', { name: 'نظرة عامة', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('إجمالي المبيعات (GMV)')).toBeVisible();
  await expect(page.getByText('منحنى الأداء اليومي')).toBeVisible();
  await expect(page.getByText('توزيع حالات الطلبات')).toBeVisible();
  await expect(page.getByText('أوقات الذروة (بتوقيت القاهرة)')).toBeVisible();
  await expect(page.getByText('الأصناف الأكثر طلباً')).toBeVisible();
  await expect(page.getByText('طبق كشري مخصوص')).toBeVisible();

  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-analytics-desktop.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: '7 أيام', exact: true }).click();
  await expect
    .poll(
      () =>
        fixture.calls.filter((call) => call.path === '/admin/analytics').length,
    )
    .toBeGreaterThanOrEqual(2);

  await page.getByRole('button', { name: 'الكل', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'الكل', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page
    .getByRole('button', { name: 'الطلبات', exact: true })
    .last()
    .click();
  await expect(page.getByText('إجمالي الطلبات المستلمة يومياً')).toBeVisible();

  await page.getByRole('button', { name: 'تحتاج متابعة', exact: true }).click();
  await expect(page.getByText('برجر السريع')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: join(tmpdir(), 'akeela-admin-analytics-mobile.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();

  await page.getByRole('button', { name: /مطعم بانتظار التفعيل/ }).click();
  await expect(
    page.getByRole('heading', { name: 'المطاعم', exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
test('admin searches restaurants after 1s debounce, opens restaurant workspace tabs, custom period and exports Excel', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await portalFixture(page, 'Admin');
  await login(page);

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المطاعم', exact: true })
    .click();
  await expect(page.getByText('مطعم بيت الشواية')).toBeVisible();

  const initialRestCalls = fixture.calls.filter(
    (c) => c.path === '/admin/restaurants',
  ).length;
  const searchInput = page.getByLabel('بحث باسم المطعم أو اسم المالك');
  await searchInput.fill('الشواية');
  // Must NOT immediately fire before 1 second debounce
  await page.waitForTimeout(350);
  expect(
    fixture.calls.filter((c) => c.path === '/admin/restaurants').length,
  ).toBe(initialRestCalls);

  // Fires after 1 second debounce
  await expect
    .poll(
      () => fixture.calls.filter((c) => c.path === '/admin/restaurants').length,
      { timeout: 2500 },
    )
    .toBeGreaterThan(initialRestCalls);

  await page.getByRole('button', { name: 'مراجعة المطعم' }).click();
  await page.getByRole('button', { name: 'الانتقال إلى المطعم' }).click();

  await expect(
    page.getByRole('heading', { name: 'مطعم بيت الشواية', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'مؤشرات مكاسب المطعم' })
      .getByText('صافي مبيعات الطعام'),
  ).toBeVisible();
  await expect(page.getByText('جدول المكاسب اليومية')).toBeVisible();

  // Apply custom date range
  await page.getByLabel('من تاريخ').fill('2026-11-01');
  await page.getByLabel('إلى تاريخ').fill('2026-11-15');
  await page.getByRole('button', { name: 'عرض الفترة' }).click();
  await expect(
    page.getByText('من 2026-11-01 إلى 2026-11-15').first(),
  ).toBeVisible();

  // Trigger Excel export download
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'تصدير تقرير المكاسب (Excel)' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^akeela-restaurant-7-earnings-2026-11-01_to_2026-11-15\.xlsx$/,
  );

  // Switch to Orders tab
  await page.getByRole('tab', { name: 'طلبات المطعم' }).click();
  await expect(
    page.getByRole('cell', { name: '#1248', exact: true }),
  ).toBeVisible();

  // Switch to Profile & Menu tab
  await page.getByRole('tab', { name: 'بيانات المطعم والمنيو' }).click();
  await expect(page.getByText('ملخص قائمة الطعام والتشغيل الحي')).toBeVisible();

  // Go back to restaurants list
  await page.getByRole('button', { name: 'العودة إلى المطاعم' }).click();
  await expect(
    page.getByRole('heading', { name: 'المطاعم', exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
