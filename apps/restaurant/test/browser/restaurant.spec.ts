import { mockMapTiles } from './fixtures';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await mockMapTiles(page);
});
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, login, profile } from './fixtures';

test('desktop: identity, orders, details, acceptance and contract-safe category creation', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const writes = await setup(page);
  await page.goto('/');
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-login.png'),
  });
  await login(page);
  await expect(page).toHaveTitle('AKEELA - المطعم - التحليلات');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-home.png'),
  });
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();
  await expect(
    page.getByRole('cell', { name: '#1084', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'عرض التفاصيل', exact: true })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toContainText('بدون بصل');
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-order.png'),
  });
  await page.getByRole('button', { name: 'قبول الطلب', exact: true }).click();
  await page.getByRole('button', { name: 'تأكيد', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByText('مقبول', { exact: true }),
  ).toBeVisible();
  expect(writes.find((write) => write.path.endsWith('/accept'))?.body).toEqual(
    {},
  );
  await page.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await page.getByRole('button', { name: 'التصنيفات', exact: true }).click();
  await page.getByRole('button', { name: 'إضافة تصنيف', exact: true }).click();
  await page.getByLabel('اسم التصنيف', { exact: true }).fill('وجبات');
  await page.getByRole('button', { name: 'حفظ التصنيف' }).click();
  await expect(
    page.getByRole('cell', { name: 'وجبات', exact: true }),
  ).toBeVisible();
  expect(
    writes.find((write) => write.path === '/restaurant/categories')?.body,
  ).toEqual({ cat_title: 'وجبات', is_active: true });
  await page.getByRole('button', { name: 'المنتجات', exact: true }).click();
  await page.getByRole('button', { name: 'إضافة منتج' }).click();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-product.png'),
  });
  await page.getByLabel('اسم المنتج').fill('برجر');
  const productCategoryBox = page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'التصنيف', exact: true });
  await productCategoryBox.click();
  await expect(page.getByRole('listbox', { name: 'التصنيف' })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-product-category-open.png'),
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name: 'التصنيف' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible();
  await productCategoryBox.click();
  await page.locator('[role="option"][data-value="100"]').click();
  await page.getByLabel('السعر بالجنيه المصري').fill('100.00');
  await page.getByRole('button', { name: 'حفظ المنتج' }).click();
  expect(
    writes.find((write) => write.path === '/restaurant/products')?.body,
  ).toEqual({
    prod_name: 'برجر',
    is_active: true,
    cat_id: '100',
    prod_description: null,
    price: '100.00',
  });
  expect(errors).toEqual([]);
  await page.reload();
  await expect(page.getByRole('navigation')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'المنتجات', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});
test('mobile RTL navigation and non-overflowing first screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'تحليلات المطعم', exact: true }),
  ).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-mobile.png'),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page.getByRole('button', { name: 'ملف المطعم', exact: true }).click();
  await expect(page.getByLabel('عنوان الاستلام')).toHaveValue(
    profile.rest_address,
  );
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page.getByRole('button', { name: 'المنتجات', exact: true }).click();
  await page.getByRole('button', { name: 'إضافة منتج' }).click();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-product-mobile.png'),
  });
  await page
    .getByRole('button', { name: 'حفظ المنتج', exact: true })
    .scrollIntoViewIfNeeded();
  await expect(
    page.getByRole('button', { name: 'حفظ المنتج', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('Pending owner can only read own status/profile/account; management stays disabled', async ({
  page,
}) => {
  await setup(page, 'Pending');
  await page.goto('/');
  await page
    .getByLabel('البريد الإلكتروني', { exact: true })
    .fill('owner@example.com');
  await page.getByLabel('كلمة المرور', { exact: true }).fill('Password123');
  await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'خطوتك التالية: تفعيل المطعم' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'الطلبات', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'ملف المطعم', exact: true }).click();
  await expect(page.getByLabel('اسم المطعم', { exact: true })).toBeDisabled();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-pending.png'),
  });
});
test('network failure renders retry instead of a fabricated dashboard', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/login', (route) => route.abort());
  await page.goto('/');
  await page
    .getByLabel('البريد الإلكتروني', { exact: true })
    .fill('owner@example.com');
  await page.getByLabel('كلمة المرور', { exact: true }).fill('Password123');
  await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('تعذّر الاتصال');
});

test('registration creates only the documented nested profile, then verifies email', async ({
  page,
}) => {
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({
    longitude: Number(profile.longitude),
    latitude: Number(profile.latitude),
  });
  const writes = await setup(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'إنشاء حساب مطعم', exact: true })
    .click();
  await page.getByLabel('اسم المالك').fill('مالك المطعم');
  await page
    .getByLabel('البريد الإلكتروني', { exact: true })
    .fill('owner@example.com');
  await page.getByLabel('رقم الهاتف').fill('+201000000000');
  await page.getByLabel('كلمة المرور', { exact: true }).fill('Password123');
  await page.getByLabel('اسم المطعم', { exact: true }).fill('مطبخ أكيلة');
  await page.getByLabel('عنوان المطعم').fill(profile.rest_address);
  await expect(page.getByLabel('خط الطول')).toHaveValue(profile.longitude);
  await expect(page.getByLabel('خط العرض')).toHaveValue(profile.latitude);
  await page.getByLabel('وقت الفتح (القاهرة)').fill('10:00');
  await page.getByLabel('وقت الإغلاق (القاهرة)').fill('02:00');
  await page
    .getByRole('button', { name: 'إنشاء حساب مطعم', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'تأكيد البريد الإلكتروني' }),
  ).toBeVisible();
  const body = writes.find(
    (write) => write.path === '/auth/register/restaurant',
  )?.body as Record<string, unknown>;
  expect(body.profile).toEqual({
    rest_title: 'مطبخ أكيلة',
    rest_address: profile.rest_address,
    longitude: profile.longitude,
    latitude: profile.latitude,
    opens_at: '10:00:00',
    closes_at: '02:00:00',
  });
  expect(body).not.toHaveProperty('activation_status');
  expect(body).not.toHaveProperty('role');
  await page.getByLabel('رمز التحقق').fill('123456');
  await page.getByRole('button', { name: 'تأكيد البريد', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'أهلًا بعودتك' }),
  ).toBeVisible();
  expect(writes.some((write) => write.path === '/auth/login')).toBe(false);
  await expect(
    page.getByRole('button', { name: 'تسجيل الدخول', exact: true }),
  ).toBeEnabled();
});

test('offers use Cairo dates and decimal strings; orders filter only supported status', async ({
  page,
}) => {
  const writes = await setup(page);
  await login(page);
  await page.getByRole('button', { name: 'العروض', exact: true }).click();
  await page.getByRole('button', { name: 'إضافة عرض', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByRole('group', { name: 'حالة العرض' }),
  ).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('group', { name: 'حالة العرض' })
    .getByRole('button', { name: 'غير مفعّل', exact: true })
    .click();
  await expect(
    page
      .getByRole('dialog')
      .getByRole('group', { name: 'حالة العرض' })
      .getByRole('button', { name: 'غير مفعّل', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page
    .getByRole('dialog')
    .getByRole('group', { name: 'حالة العرض' })
    .getByRole('button', { name: 'مفعّل', exact: true })
    .click();
  await page.getByLabel('اسم العرض').fill('غداء الصيف');
  await page.getByLabel('السعر الأصلي (ج.م)').fill('150.00');
  await page.getByLabel('سعر العرض (ج.م)').fill('130.00');

  // Verify warning when StartDate is before today
  await page.getByLabel('بداية العرض', { exact: true }).fill('2020-01-01');
  await expect(
    page
      .getByRole('dialog')
      .getByText('بداية العرض لا يمكن أن تكون في تاريخ سابق لليوم.'),
  ).toBeVisible();

  // Verify warning when EndDate is before StartDate
  await page.getByLabel('بداية العرض', { exact: true }).fill('2027-07-05');
  await page.getByLabel('نهاية العرض', { exact: true }).fill('2027-07-01');
  await expect(
    page
      .getByRole('dialog')
      .getByText('نهاية العرض يجب أن تكون في نفس يوم البداية أو بعده.'),
  ).toBeVisible();

  // Same-day 1-day offer is allowed and spans Cairo 00:00:00 -> 23:59:59
  await page.getByLabel('بداية العرض', { exact: true }).fill('2027-07-01');
  await page.getByLabel('نهاية العرض', { exact: true }).fill('2027-07-01');
  await expect(
    page.getByRole('dialog').getByText(/عرض لمدة يوم واحد/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'حفظ العرض', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    writes.find((write) => write.path === '/restaurant/offers')?.body,
  ).toEqual({
    offer_title: 'غداء الصيف',
    is_active: true,
    offer_description: null,
    initial_price: '150.00',
    real_price: '130.00',
    starts_at: '2027-06-30T21:00:00.000Z',
    expires_at: '2027-07-01T20:59:59.000Z',
  });
  await expect(page.getByRole('row', { name: /غداء الصيف/ })).toBeVisible();
  await page
    .getByRole('row', { name: /غداء الصيف/ })
    .getByRole('button', { name: 'مسح غداء الصيف', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'مسح العرض نهائياً', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /غداء الصيف/ })).toHaveCount(0);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();
  await expect
    .poll(async () => {
      const [rstStatusBox, rstDayBox, rstResetBox, rstFilterPadBottom] =
        await Promise.all([
          page
            .getByRole('combobox', { name: 'الحالة', exact: true })
            .boundingBox(),
          page.getByLabel('من تاريخ — اليوم', { exact: true }).boundingBox(),
          page
            .getByRole('button', { name: 'إعادة ضبط الفلاتر', exact: true })
            .boundingBox(),
          page
            .locator('.filter-bar')
            .evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom)),
        ]);
      if (!rstStatusBox || !rstDayBox || !rstResetBox) return false;
      return (
        rstFilterPadBottom >= 14 &&
        Math.abs(rstStatusBox.y - rstDayBox.y) <= 1 &&
        Math.abs(rstResetBox.y - rstDayBox.y) <= 1 &&
        Math.abs(rstResetBox.height - rstDayBox.height) <= 1
      );
    })
    .toBe(true);
  await page.getByRole('combobox', { name: 'الحالة', exact: true }).click();
  await page.locator('[role="option"][data-value="Accepted"]').click();
  await expect(page.getByRole('row')).toHaveCount(2);
  await expect(
    page.getByRole('cell', { name: '#1083', exact: true }),
  ).toBeVisible();
});

test('tablet composition, password recovery and absence of framework overlay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const writes = await setup(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'نسيت كلمة المرور؟' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@example.com');
  await page.getByRole('button', { name: 'إرسال رمز الاستعادة' }).click();
  await page.getByLabel('رمز التحقق').fill('123456');
  await page.getByLabel('كلمة المرور الجديدة').fill('NewPassword123');
  await page.getByRole('button', { name: 'حفظ كلمة المرور' }).click();
  expect(
    writes.find((write) => write.path === '/auth/reset-password')?.body,
  ).toEqual({
    email: 'owner@example.com',
    otp: '123456',
    new_password: 'NewPassword123',
  });
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'تحليلات المطعم', exact: true }),
  ).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-tablet.png'),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
});

test('restaurant analytics page supports ranges, chart toggles, menu insights, and responsive layout', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1536, height: 960 });
  await setup(page);
  await login(page);

  await page.getByRole('button', { name: 'التحليلات', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'تحليلات المطعم', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('صافي مبيعات الطعام')).toBeVisible();
  await expect(page.getByText('العملاء العائدون (الولاء)')).toBeVisible();
  await expect(page.getByText('عائد الإضافات الإضافي')).toBeVisible();
  await expect(page.getByText('برجر مشوي مخصوص')).toBeVisible();
  await expect(page.getByText('صوص شيدر سايح')).toBeVisible();

  await page.screenshot({
    path: join(tmpdir(), 'akeela-restaurant-analytics-desktop.png'),
    fullPage: true,
    animations: 'disabled',
  });

  await page.getByRole('button', { name: '7 أيام', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '7 أيام', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'الكل', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'الكل', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page
    .getByRole('group', { name: 'معيار منحنى مبيعات المطعم' })
    .getByRole('button', { name: 'الطلبات', exact: true })
    .click();
  await expect(
    page.getByText('إجمالي الطلبات الواردة للمطعم يومياً'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'تحتاج ترويج', exact: true }).click();
  await expect(page.getByText('عصير جوافة فريش')).toBeVisible();

  await page
    .getByRole('group', { name: 'عرض الإضافات والتصنيفات' })
    .getByRole('button', { name: 'التصنيفات', exact: true })
    .click();
  await expect(page.getByText('السندويتشات')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: join(tmpdir(), 'akeela-restaurant-analytics-mobile.png'),
    fullPage: true,
    animations: 'disabled',
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await page.getByRole('button', { name: /طلب جديد بانتظار القبول/ }).click();
  await expect(
    page.getByRole('heading', { name: 'الطلبات', exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('catalog swap ordering, category details with move/unlink/delete, and unlinked products/addons pools', async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 920 });
  await setup(page);
  await login(page);

  // 1. Categories: auto-order + atomic swap selector
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'التصنيفات', exact: true })
    .click();
  await page.getByRole('button', { name: 'إضافة تصنيف', exact: true }).click();
  await page.getByLabel('اسم التصنيف', { exact: true }).fill('المشويات');
  await page.getByRole('button', { name: 'حفظ التصنيف', exact: true }).click();

  await page.getByRole('button', { name: 'إضافة تصنيف', exact: true }).click();
  await page.getByLabel('اسم التصنيف', { exact: true }).fill('المشروبات');
  await page.getByRole('button', { name: 'حفظ التصنيف', exact: true }).click();

  // Swap المشروبات (#3) with السندويتشات (#1)
  await page
    .getByRole('row', { name: /المشروبات/ })
    .getByRole('button', { name: 'تعديل', exact: true })
    .click();
  const swapSelect = page.getByRole('combobox', {
    name: 'ترتيب العرض (تبديل مع تصنيف موجود)',
  });
  await expect(swapSelect).toHaveAttribute('data-value', '3');
  await swapSelect.click();
  await page.locator('[role="option"][data-value="1"]').click();
  await page.getByRole('button', { name: 'حفظ التصنيف', exact: true }).click();

  const catRows = page.locator('tbody tr');
  await expect(catRows.nth(0)).toContainText('المشروبات');
  await expect(catRows.nth(0)).toContainText('#1');
  await expect(catRows.nth(2)).toContainText('السندويتشات');
  await expect(catRows.nth(2)).toContainText('#3');

  // 2. Add two products under السندويتشات + one unlinked draft product
  await page.getByRole('button', { name: 'المنتجات', exact: true }).click();
  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  await page.getByLabel('اسم المنتج').fill('شاورما فراخ');
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'التصنيف', exact: true })
    .click();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-product-category-multi-open.png'),
  });
  await page.locator('[role="option"][data-value="100"]').click();
  await page.getByLabel('السعر بالجنيه المصري').fill('85.00');
  await page.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();

  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  await page.getByLabel('اسم المنتج').fill('برجر كلاسيك');
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'التصنيف', exact: true })
    .click();
  await page.locator('[role="option"][data-value="100"]').click();
  await page.getByLabel('السعر بالجنيه المصري').fill('110.00');
  await page.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();

  // Unlinked draft product starts inactive with disabled checkbox
  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  await page.getByLabel('اسم المنتج').fill('بطاطس مقرمشة');
  await expect(page.getByLabel('متاح للطلب')).toBeDisabled();
  await page.getByLabel('السعر بالجنيه المصري').fill('35.00');
  await page.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();

  // 2b. Verify pool count badges + left-aligned product name search bar aligned on the same row as category filter
  const poolGroup = page.getByRole('group', {
    name: 'تصفية المنتجات حسب الربط',
  });
  await expect(
    poolGroup.getByRole('button', { name: /كل المنتجات/ }),
  ).toContainText('3');
  await expect(
    poolGroup.getByRole('button', { name: /مربوطة بتصنيف/ }),
  ).toContainText('2');
  await expect(
    poolGroup.getByRole('button', { name: /غير مربوطة \(غير مفعّلة\)/ }),
  ).toContainText('1');
  const searchInput = page.getByRole('searchbox', {
    name: 'بحث في المنتجات',
    exact: true,
  });
  const toolbarCatFilter = page.getByRole('combobox', {
    name: 'التصنيف',
    exact: true,
  });
  await expect(searchInput).toBeVisible();
  const [searchBox, catBox] = await Promise.all([
    searchInput.boundingBox(),
    toolbarCatFilter.boundingBox(),
  ]);
  expect(searchBox && catBox).toBeTruthy();
  expect(Math.abs(searchBox!.y - catBox!.y)).toBeLessThanOrEqual(2);
  expect(searchBox!.x).toBeLessThan(catBox!.x);
  await toolbarCatFilter.click();
  await expect(page.getByRole('listbox', { name: 'التصنيف' })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-products-toolbar-search-filter.png'),
  });
  await page.keyboard.press('Escape');
  await searchInput.fill('شاورما');
  await expect(page.getByRole('row', { name: /شاورما فراخ/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /برجر كلاسيك/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).click();
  await expect(page.getByRole('row', { name: /برجر كلاسيك/ })).toBeVisible();

  // 3. Category Details: disabled Delete until products moved/unlinked, then unlocked!
  await page.getByRole('button', { name: 'التصنيفات', exact: true }).click();
  await expect(
    page.getByRole('columnheader', { name: 'عدد المنتجات', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('row', { name: /المشروبات/ })).toContainText(
    'فارغ (0)',
  );
  await expect(
    page.getByRole('button', { name: 'السندويتشات', exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-catalog-categories.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'السندويتشات', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'السندويتشات', exact: true }),
  ).toBeVisible();

  // Test "إضافة منتجات" dialog inside Category Details: green "إضافة" -> red "حذف" -> green "إضافة"
  await page.getByRole('button', { name: 'إضافة منتجات', exact: true }).click();
  const pickDialog = page.getByRole('dialog');
  const friesRow = pickDialog
    .locator('.cat-product-pick-row')
    .filter({ hasText: 'بطاطس مقرمشة' });
  await expect(
    friesRow.getByRole('button', { name: 'إضافة', exact: true }),
  ).toBeVisible();
  await friesRow.getByRole('button', { name: 'إضافة', exact: true }).click();
  await expect(
    friesRow.getByRole('button', { name: 'حذف', exact: true }),
  ).toBeVisible();
  await friesRow.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(
    friesRow.getByRole('button', { name: 'إضافة', exact: true }),
  ).toBeVisible();
  await pickDialog.getByRole('button', { name: 'تم', exact: true }).click();

  const deleteCatBtn = page.getByRole('button', {
    name: 'مسح التصنيف',
    exact: true,
  });
  await expect(deleteCatBtn).toBeVisible();
  await expect(deleteCatBtn).toBeDisabled();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-catalog-category-details.png'),
    animations: 'disabled',
  });

  // Move شاورما فراخ to المشويات via modal
  await page
    .getByRole('row', { name: /شاورما فراخ/ })
    .getByRole('button', { name: 'نقل لتصنيف آخر', exact: true })
    .click();
  await page
    .getByRole('combobox', { name: 'التصنيف المستهدف', exact: true })
    .click();
  await page.locator('[role="option"][data-value="101"]').click();
  await page.getByRole('button', { name: 'نقل المنتج', exact: true }).click();
  await expect(page.getByRole('row', { name: /شاورما فراخ/ })).toHaveCount(0);

  // Unlink برجر كلاسيك via confirmation modal
  await page
    .getByRole('row', { name: /برجر كلاسيك/ })
    .getByRole('button', { name: 'فك الربط', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'تأكيد فك الربط', exact: true })
    .click();

  // Delete button unlocks immediately when category reaches 0 products!
  await expect(deleteCatBtn).toBeEnabled();
  await deleteCatBtn.click();
  await page
    .getByRole('button', { name: 'مسح التصنيف نهائياً', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'التصنيفات', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('row', { name: /السندويتشات/ })).toHaveCount(0);

  // 4. Unlinked Products Pool: link auto-activates, delete permanently deletes
  await page.getByRole('button', { name: 'المنتجات', exact: true }).click();
  await page
    .getByRole('group', { name: 'تصفية المنتجات حسب الربط' })
    .getByRole('button', { name: /غير مربوطة \(غير مفعّلة\)/ })
    .click();
  await expect(page.getByRole('row', { name: /برجر كلاسيك/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /بطاطس مقرمشة/ })).toBeVisible();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-catalog-unlinked-products.png'),
    animations: 'disabled',
  });

  // Link برجر كلاسيك -> auto-activates & leaves unlinked pool
  await page
    .getByRole('row', { name: /برجر كلاسيك/ })
    .getByRole('button', { name: 'ربط بتصنيف', exact: true })
    .click();
  await page
    .getByRole('combobox', { name: 'التصنيف المستهدف', exact: true })
    .click();
  await page.locator('[role="option"][data-value="101"]').click();
  await page
    .getByRole('button', { name: 'ربط وتفعيل المنتج', exact: true })
    .click();
  await expect(page.getByRole('row', { name: /برجر كلاسيك/ })).toHaveCount(0);

  // Permanently delete بطاطس مقرمشة
  await page
    .getByRole('row', { name: /بطاطس مقرمشة/ })
    .getByRole('button', { name: 'مسح بطاطس مقرمشة', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'مسح المنتج نهائياً', exact: true })
    .click();
  await expect(
    page.getByText('لا توجد منتجات غير مربوطة حالياً.'),
  ).toBeVisible();

  // 5. Smart Addon Scopes: restaurant-wide ('all'), category-scoped ('categories'), product-scoped ('products'), inherited preview, and 1-click delete
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click();

  // 5a. Restaurant-wide addon (default scope = 'all', active immediately!)
  await page.getByRole('button', { name: 'إضافة إضافة', exact: true }).click();
  let addonDialog = page.getByRole('dialog');
  await expect(addonDialog.getByLabel('مفعّل')).toBeChecked();
  await expect(addonDialog.getByLabel('مفعّل')).toBeEnabled();
  await addonDialog.getByLabel('اسم الإضافة').fill('صوص ثومية');
  await addonDialog.getByLabel('السعر بالجنيه المصري').fill('15.00');
  await addonDialog
    .getByRole('button', { name: 'حفظ الإضافة', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /صوص ثومية/ })).toContainText(
    'مفعّل',
  );
  await expect(page.getByRole('row', { name: /صوص ثومية/ })).toContainText(
    'كل منتجات المطعم',
  );

  // 5b. Category-scoped addon (select "المشويات" chip inline -> active immediately!)
  await page.getByRole('button', { name: 'إضافة إضافة', exact: true }).click();
  addonDialog = page.getByRole('dialog');
  await addonDialog.getByLabel('اسم الإضافة').fill('صوص شيدر');
  await addonDialog.getByLabel('السعر بالجنيه المصري').fill('20.00');
  await addonDialog
    .getByRole('group', { name: 'نطاق ظهور الإضافة' })
    .getByRole('button', { name: /تصنيفات محددة/ })
    .click();
  await expect(addonDialog.getByLabel('مفعّل')).toBeDisabled();
  await addonDialog.getByRole('button', { name: /المشويات/ }).click();
  await expect(addonDialog.getByLabel('مفعّل')).toBeChecked();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-smart-addon-modal-categories.png'),
    animations: 'disabled',
  });
  await addonDialog
    .getByRole('button', { name: 'حفظ الإضافة', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /صوص شيدر/ })).toContainText(
    'المشويات',
  );

  // 5c. Product-scoped addon (grouped product picker)
  await page.getByRole('button', { name: 'إضافة إضافة', exact: true }).click();
  addonDialog = page.getByRole('dialog');
  await addonDialog.getByLabel('اسم الإضافة').fill('خبز محمص');
  await addonDialog.getByLabel('السعر بالجنيه المصري').fill('10.00');
  await addonDialog
    .getByRole('group', { name: 'نطاق ظهور الإضافة' })
    .getByRole('button', { name: /منتجات محددة/ })
    .click();
  await addonDialog.getByLabel('برجر كلاسيك').check();
  await addonDialog
    .getByRole('button', { name: 'حفظ الإضافة', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /خبز محمص/ })).toContainText(
    'مربوطة بـ 1 منتج',
  );

  await page.screenshot({
    path: join(tmpdir(), 'akeela-smart-addons-list.png'),
    animations: 'disabled',
  });

  // Verify scope toggle bar counts (3 total: 1 all, 1 categories, 1 products)
  const addonScopeGroup = page.getByRole('group', {
    name: 'تصفية الإضافات حسب النطاق',
  });
  await expect(
    addonScopeGroup.getByRole('button', { name: /كل الإضافات/ }),
  ).toContainText('3');
  await expect(
    addonScopeGroup.getByRole('button', { name: /كل المطعم/ }),
  ).toContainText('1');
  await expect(
    addonScopeGroup.getByRole('button', { name: /حسب التصنيف/ }),
  ).toContainText('1');
  await expect(
    addonScopeGroup.getByRole('button', { name: /حسب المنتج/ }),
  ).toContainText('1');

  await addonScopeGroup.getByRole('button', { name: /حسب التصنيف/ }).click();
  await expect(page.getByRole('row', { name: /صوص شيدر/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /صوص ثومية/ })).toHaveCount(0);
  await addonScopeGroup.getByRole('button', { name: /كل الإضافات/ }).click();

  // 5d. Verify Product "إضافات المنتج" dialog displays inherited restaurant-wide & category addons
  await page.getByRole('button', { name: 'المنتجات', exact: true }).click();
  await page
    .getByRole('row', { name: /برجر كلاسيك/ })
    .getByRole('button', { name: 'إضافات برجر كلاسيك', exact: true })
    .click();
  const prodAddonsDialog = page.getByRole('dialog');
  await expect(prodAddonsDialog).toContainText(
    'إضافات مُطبَّقة تلقائياً على هذا المنتج',
  );
  await expect(prodAddonsDialog).toContainText('صوص ثومية');
  await expect(prodAddonsDialog).toContainText('صوص شيدر');
  await expect(prodAddonsDialog.getByLabel('خبز محمص')).toBeChecked();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-smart-addon-product-inherited.png'),
    animations: 'disabled',
  });
  await prodAddonsDialog
    .getByRole('button', { name: 'تم', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 5e. 1-click delete works directly on active scoped addons
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click();
  await page
    .getByRole('row', { name: /صوص ثومية/ })
    .getByRole('button', { name: 'مسح صوص ثومية', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'مسح الإضافة نهائياً', exact: true })
    .click();
  await expect(page.getByRole('row', { name: /صوص ثومية/ })).toHaveCount(0);

  // 6. Mobile responsive overflow check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page.getByRole('button', { name: 'التصنيفات', exact: true }).click();
  await page.screenshot({
    path: join(tmpdir(), 'akeela-catalog-mobile.png'),
    animations: 'disabled',
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('analytics navbar brand, compact open/closed bar, alerts+range toolbar, and profile open/closed toggle', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  const writes = await setup(page);
  await login(page);

  // 1. Restaurant name is centered in topbar, not above the analytics heading
  const topbar = page.locator('header.topbar');
  const brand = topbar.locator('.topbar-brand');
  await expect(brand).toBeVisible();
  await expect(brand).toContainText(profile.rest_title);
  await expect(page.locator('.rst-hero-brand')).not.toContainText(
    profile.rest_title,
  );
  const topbarBox = (await topbar.boundingBox())!;
  const brandBox = (await brand.boundingBox())!;
  expect(
    Math.abs(
      brandBox.x + brandBox.width / 2 - (topbarBox.x + topbarBox.width / 2),
    ),
  ).toBeLessThan(24);

  // 2. Service bar sits inside .rst-hero (~half width), has no "إدارة المطعم", uses مفتوح / مغلق
  const hero = page.locator('.rst-hero');
  const band = hero.locator('.rst-service-band');
  await expect(band).toBeVisible();
  await expect(band.getByRole('button', { name: 'إدارة المطعم' })).toHaveCount(
    0,
  );
  const heroBox = (await hero.boundingBox())!;
  const bandBox = (await band.boundingBox())!;
  expect(bandBox.width).toBeLessThanOrEqual(heroBox.width * 0.56);
  const titleBox = (await page.locator('.rst-hero-brand').boundingBox())!;
  expect(Math.abs(bandBox.y - titleBox.y)).toBeLessThan(40);

  const analyticsToggle = band.getByRole('group', {
    name: 'حالة استقبال الطلبات',
  });
  await expect(
    analyticsToggle.getByRole('button', { name: 'مفتوح', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await analyticsToggle
    .getByRole('button', { name: 'مغلق', exact: true })
    .click();
  await expect(
    analyticsToggle.getByRole('button', { name: 'مغلق', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(band).toContainText('مغلق');

  // 3. Date range filter is aligned horizontally with alerts row (.rst-toolbar)
  const alerts = page.locator('.rst-toolbar .rst-alerts');
  const rangeSeg = page.locator('.rst-toolbar .rst-seg');
  await expect(alerts).toBeVisible();
  await expect(rangeSeg).toBeVisible();
  const alertsBox = (await alerts.boundingBox())!;
  const rangeBox = (await rangeSeg.boundingBox())!;
  expect(Math.abs(alertsBox.y - rangeBox.y)).toBeLessThan(36);

  // 4. Profile page uses the exact same مفتوح / مغلق toggle
  await brand.click();
  await expect(
    page.getByRole('heading', { name: 'ملف المطعم', exact: true }),
  ).toBeVisible();
  const profileToggle = page.getByRole('group', {
    name: 'حالة استقبال الطلبات',
  });
  await expect(
    profileToggle.getByRole('button', { name: 'مغلق', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await profileToggle
    .getByRole('button', { name: 'مفتوح', exact: true })
    .click();
  await expect(
    profileToggle.getByRole('button', { name: 'مفتوح', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  expect(
    writes.filter((w) => w.path === '/restaurant/profile').map((w) => w.body),
  ).toEqual([{ is_active: false }, { is_active: true }]);
});

test('products reject duplicate names inside the same category but allow them across different categories', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await setup(page);
  await login(page);

  // Add a second category so we can test cross-category creation and move conflict
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'التصنيفات', exact: true })
    .click();
  await page.getByRole('button', { name: 'إضافة تصنيف', exact: true }).click();
  await page.getByLabel('اسم التصنيف', { exact: true }).fill('المشويات');
  await page.getByRole('button', { name: 'حفظ التصنيف', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Create initial product inside "السندويتشات"
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المنتجات', exact: true })
    .click();
  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('اسم المنتج').fill('شاورما فراخ');
  await dialog.getByRole('combobox', { name: 'التصنيف', exact: true }).click();
  await page.locator('[role="option"][data-value="100"]').click();
  await dialog.getByLabel('السعر بالجنيه المصري').fill('75.00');
  await dialog.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Attempt to create a duplicate (with extra spaces) inside the SAME category -> 409 Arabic alert + field highlight
  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('اسم المنتج').fill('  شاورما   فراخ ');
  await dialog.getByRole('combobox', { name: 'التصنيف', exact: true }).click();
  await page.locator('[role="option"][data-value="100"]').click();
  await dialog.getByLabel('السعر بالجنيه المصري').fill('80.00');
  await dialog.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();

  await expect(dialog.getByRole('alert')).toContainText(
    'يوجد منتج آخر بهذا الاسم داخل نفس التصنيف بالفعل.',
  );
  await expect(dialog.getByLabel('اسم المنتج')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(dialog).toContainText('اختر اسمًا مختلفًا أو غيّر التصنيف.');

  // Switching to a DIFFERENT category ("المشويات") clears the conflict and succeeds with the same name
  await dialog.getByRole('combobox', { name: 'التصنيف', exact: true }).click();
  await page.locator('[role="option"][data-value="101"]').click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Moving the product in "المشويات" into "السندويتشات" via MoveProductDialog shows the Arabic conflict alert
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'التصنيفات', exact: true })
    .click();
  await page.getByRole('button', { name: 'المشويات', exact: true }).click();
  await page
    .getByRole('row', { name: /شاورما فراخ/ })
    .getByRole('button', { name: 'نقل لتصنيف آخر', exact: true })
    .click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'نقل المنتج', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'يوجد منتج آخر بهذا الاسم داخل نفس التصنيف بالفعل.',
  );
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('unlinking a product from its edit dialog reopens the dialog with red unlinked category highlight and enabled delete', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await setup(page);
  await login(page);

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المنتجات', exact: true })
    .click();

  // Open Add Product dialog -> starts unlinked ("بدون تصنيف") with persistent translucent red highlight even unfocused
  await page.getByRole('button', { name: 'إضافة منتج', exact: true }).click();
  let dialog = page.getByRole('dialog');
  let catSelect = dialog.getByRole('combobox', {
    name: 'التصنيف',
    exact: true,
  });
  await expect(catSelect).toHaveAttribute('data-tone', 'danger');
  const unlinkedBoxShadow = await catSelect.evaluate(
    (el) => getComputedStyle(el).boxShadow,
  );
  expect(unlinkedBoxShadow).not.toBe('none');

  // Selecting a real category removes the red highlight immediately
  await dialog.getByLabel('اسم المنتج').fill('كفتة مشوية');
  await catSelect.click();
  await page.locator('[role="option"][data-value="100"]').click();
  await expect(catSelect).not.toHaveAttribute('data-tone', 'danger');
  await dialog.getByLabel('السعر بالجنيه المصري').fill('120.00');
  await dialog.getByRole('button', { name: 'حفظ المنتج', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Open Edit dialog on the linked product -> category highlight is neutral, delete is disabled
  await page
    .getByRole('row', { name: /كفتة مشوية/ })
    .getByRole('button', { name: 'تعديل', exact: true })
    .click();
  dialog = page.getByRole('dialog');
  catSelect = dialog.getByRole('combobox', { name: 'التصنيف', exact: true });
  await expect(catSelect).not.toHaveAttribute('data-tone', 'danger');
  await expect(
    dialog.getByRole('button', { name: 'مسح المنتج نهائياً', exact: true }),
  ).toBeDisabled();

  // Click "فك الربط من التصنيف" -> confirm -> SAME edit dialog reopens directly with red category highlight & delete enabled
  await dialog
    .getByRole('button', { name: 'فك الربط من التصنيف', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'فك ربط المنتج من التصنيف' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'تأكيد فك الربط', exact: true })
    .click();

  dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('heading', { name: 'تعديل منتج', exact: true }),
  ).toBeVisible();
  await expect(dialog).toContainText('تم فك ربط المنتج من التصنيف.');
  catSelect = dialog.getByRole('combobox', { name: 'التصنيف', exact: true });
  await expect(catSelect).toHaveAttribute('data-tone', 'danger');
  await expect(catSelect).toContainText('بدون تصنيف');
  const reopenedDeleteBtn = dialog.getByRole('button', {
    name: 'مسح المنتج نهائياً',
    exact: true,
  });
  await expect(reopenedDeleteBtn).toBeEnabled();

  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-product-reopened-after-unlink.png'),
  });

  // Complete deletion directly from the reopened modal
  await reopenedDeleteBtn.click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'مسح المنتج نهائياً', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /كفتة مشوية/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('addon product picker uses pagination, branded category checkboxes, and full-bar click selection', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const writes = await setup(page);

  const mockCategories = [
    {
      cat_id: '100',
      cat_title: 'السندويتشات',
      display_order: 1,
      is_active: true,
      product_count: 6,
    },
    {
      cat_id: '101',
      cat_title: 'المشويات',
      display_order: 2,
      is_active: true,
      product_count: 5,
    },
  ];
  const mockProducts = [
    ...Array.from({ length: 6 }, (_, i) => ({
      prod_id: String(300 + i),
      cat_id: '100',
      prod_name: `سندويتش رقم ${i + 1}`,
      prod_description: null,
      price: `${55 + i * 5}.00`,
      prod_image_url: null,
      is_active: true,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      prod_id: String(400 + i),
      cat_id: '101',
      prod_name: `مشوي رقم ${i + 1}`,
      prod_description: null,
      price: `${120 + i * 10}.00`,
      prod_image_url: null,
      is_active: true,
    })),
  ];

  await page.route(/\/api\/v1\/restaurant\/(categories|products)/, (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const url = new URL(req.url());
    if (url.pathname.endsWith('/restaurant/categories')) {
      return route.fulfill({
        status: 200,
        json: {
          success: true,
          message: 'ok',
          data: mockCategories,
          meta: { page: 1, per_page: 100, total: 2, last_page: 1 },
        },
      });
    }
    if (url.pathname.endsWith('/restaurant/products')) {
      return route.fulfill({
        status: 200,
        json: {
          success: true,
          message: 'ok',
          data: mockProducts,
          meta: { page: 1, per_page: 100, total: 11, last_page: 1 },
        },
      });
    }
    return route.fallback();
  });

  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'الإضافات', exact: true })
    .click();

  await page.getByRole('button', { name: 'إضافة إضافة', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('اسم الإضافة').fill('صوص باربكيو');
  await dialog.getByLabel('السعر بالجنيه المصري').fill('15.00');
  await dialog
    .getByRole('group', { name: 'نطاق ظهور الإضافة' })
    .getByRole('button', { name: /منتجات محددة/ })
    .click();

  // Verify pagination shows 8 rows on page 1 of 2 and no old "تحديد التصنيف" button
  await expect(dialog.locator('.addon-prod-group-row')).toHaveCount(8);
  await expect(
    dialog.getByRole('button', { name: 'تحديد التصنيف' }),
  ).toHaveCount(0);
  const pager = dialog.getByRole('navigation', {
    name: 'ترقيم صفحات المنتجات',
  });
  await expect(pager).toContainText('1–8');
  await expect(pager).toContainText('11');
  await expect(
    pager.getByRole('button', { name: 'صفحة المنتجات 1', exact: true }),
  ).toHaveAttribute('aria-current', 'page');

  // Clicking on the far-left price inside the product bar toggles its checkbox (full-bar click)
  const firstRow = dialog
    .locator('.addon-prod-group-row')
    .filter({ hasText: 'سندويتش رقم 1' });
  const rowBox = await firstRow.boundingBox();
  expect(rowBox).not.toBeNull();
  await page.mouse.click(rowBox!.x + 14, rowBox!.y + rowBox!.height / 2);
  await expect(
    dialog.getByRole('checkbox', { name: 'سندويتش رقم 1', exact: true }),
  ).toBeChecked();
  await expect(dialog.locator('.addon-target-count')).toContainText('1 من 11');
  await expect(
    dialog.locator('.addon-prod-group-head').filter({ hasText: 'السندويتشات' }),
  ).toHaveAttribute('data-indeterminate', 'true');

  // Clicking the category header bar checks all 5 products in "المشويات" across both pages
  await dialog
    .locator('.addon-prod-group-head')
    .filter({ hasText: 'المشويات' })
    .click();
  await expect(
    dialog.getByRole('checkbox', { name: 'تحديد تصنيف المشويات', exact: true }),
  ).toBeChecked();
  await expect(dialog.locator('.addon-target-count')).toContainText('6 من 11');

  await page.screenshot({
    animations: 'disabled',
    path: join(tmpdir(), 'akeela-addon-product-picker-p1.png'),
  });

  // Navigate to Page 2 -> shows remaining 3 products of "المشويات", all already checked
  await pager
    .getByRole('button', { name: 'صفحة المنتجات 2', exact: true })
    .click();
  await expect(dialog.locator('.addon-prod-group-row')).toHaveCount(3);
  await expect(pager).toContainText('9–11');
  await expect(
    dialog.getByRole('checkbox', { name: 'مشوي رقم 5', exact: true }),
  ).toBeChecked();

  // Clicking the product bar on Page 2 unchecks it -> total becomes 5 and category turns indeterminate
  await dialog
    .locator('.addon-prod-group-row')
    .filter({ hasText: 'مشوي رقم 5' })
    .click();
  await expect(
    dialog.getByRole('checkbox', { name: 'مشوي رقم 5', exact: true }),
  ).not.toBeChecked();
  await expect(dialog.locator('.addon-target-count')).toContainText('5 من 11');

  // Searching resets to Page 1 and filters cleanly
  await dialog.getByLabel('بحث في منتجات الإضافة').fill('مشوي رقم 5');
  await expect(dialog.locator('.addon-prod-group-row')).toHaveCount(1);
  await expect(pager).toContainText('1–1');

  await dialog
    .getByRole('button', { name: 'حفظ الإضافة', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const createAddonWrite = writes.find((w) => w.path === '/restaurant/addons');
  expect(createAddonWrite).toBeDefined();
  expect(
    ((createAddonWrite!.body as { product_ids?: string[] }).product_ids ?? [])
      .length,
  ).toBe(5);
  expect(errors).toEqual([]);
});

test('restaurant pagination renders arrows, numbered page buttons, ellipsis, and direct page navigation', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await setup(page);
  await page.route('**/api/v1/restaurant/products?*', async (route) => {
    const url = new URL(route.request().url());
    const p = Number(url.searchParams.get('page') || '1');
    const perPage = Number(url.searchParams.get('per_page') || '20');
    const total = 140;
    const lastPage = Math.ceil(total / perPage);
    await route.fulfill({
      json: {
        success: true,
        message: 'Records returned.',
        data: [
          {
            prod_id: String(100 + p),
            cat_id: '10',
            rest_id: '10',
            prod_name: `طبق الصفحة ${p}`,
            prod_description: 'وصف الطبق',
            prod_image_url: null,
            price: '120.00',
            is_active: true,
            created_at: '2026-11-18T12:30:00+02:00',
            updated_at: '2026-11-18T12:30:00+02:00',
          },
        ],
        meta: { page: p, per_page: perPage, total, last_page: lastPage },
      },
    });
  });

  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto('/');
  await login(page);
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'المنتجات', exact: true })
    .click();

  const pager = page.getByRole('region', { name: 'ترقيم الصفحات' });
  await expect(pager).toBeVisible();
  await expect(pager).toContainText('1–20');
  await expect(pager).toContainText('140');
  await expect(
    pager.getByRole('button', { name: 'صفحة 1', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    pager.getByRole('button', { name: 'صفحة 7', exact: true }),
  ).toBeVisible();

  await pager.getByRole('button', { name: 'صفحة 4', exact: true }).click();
  await expect(
    pager.getByRole('button', { name: 'صفحة 4', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('طبق الصفحة 4')).toBeVisible();

  await page.screenshot({
    path: join(tmpdir(), 'akeela-restaurant-smart-pager-1536.png'),
    animations: 'disabled',
  });

  await pager
    .getByRole('button', { name: 'الصفحة السابقة', exact: true })
    .click();
  await expect(
    pager.getByRole('button', { name: 'صفحة 3', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('طبق الصفحة 3')).toBeVisible();
  expect(errors).toEqual([]);
});
