import { test, expect, type Page } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  portalFixture,
  login,
} from '../../../../packages/portal/test/browser-fixtures';

interface MockSupportPhone {
  phone_id: string;
  label: string;
  phone_number: string;
  has_whatsapp: boolean;
  working_hours: string | null;
  display_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

async function mountSupportPhonesApi(page: Page) {
  const now = '2026-12-11T12:00:00.000+02:00';
  let nextId = 1;
  const store: MockSupportPhone[] = [];

  await page.route('**/api/v1/admin/support/phones**', async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const rel = url.pathname.replace(/^.*\/admin\/support\/phones/, '');

    if (rel === '' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          success: true,
          message: 'Support phones returned.',
          data: [...store].sort((a, b) => a.display_order - b.display_order),
        },
      });
    }

    if (rel === '' && method === 'POST') {
      const body = req.postDataJSON() as {
        label: string;
        phone_number: string;
        has_whatsapp?: boolean;
        working_hours?: string | null;
        is_active?: boolean;
      };
      const created: MockSupportPhone = {
        phone_id: String(nextId++),
        label: body.label,
        phone_number: body.phone_number.replace(/[\s\-()]/g, ''),
        has_whatsapp: body.has_whatsapp ?? false,
        working_hours: body.working_hours ?? null,
        display_order: store.length + 1,
        is_active: body.is_active ?? true,
        created_at: now,
        updated_at: now,
      };
      store.push(created);
      return route.fulfill({
        status: 201,
        json: { success: true, message: 'Support phone added.', data: created },
      });
    }

    const match = rel.match(/^\/(\d+)$/);
    if (match) {
      const idx = store.findIndex((p) => p.phone_id === match[1]);
      if (idx === -1) {
        return route.fulfill({
          status: 404,
          json: {
            success: false,
            message: 'Support phone not found.',
            error: { code: 'NOT_FOUND' },
          },
        });
      }
      const target = store[idx]!;
      if (method === 'PATCH') {
        const body = req.postDataJSON() as Partial<MockSupportPhone>;
        if (body.label !== undefined) target.label = body.label;
        if (body.phone_number !== undefined)
          target.phone_number = body.phone_number.replace(/[\s\-()]/g, '');
        if (body.has_whatsapp !== undefined)
          target.has_whatsapp = body.has_whatsapp;
        if (body.working_hours !== undefined)
          target.working_hours = body.working_hours;
        if (body.is_active !== undefined) target.is_active = body.is_active;
        if (body.display_order !== undefined) {
          store.splice(idx, 1);
          store.splice(body.display_order - 1, 0, target);
          store.forEach((item, i) => {
            item.display_order = i + 1;
          });
        }
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Support phone updated.',
            data: target,
          },
        });
      }
      if (method === 'DELETE') {
        store.splice(idx, 1);
        store.forEach((item, i) => {
          item.display_order = i + 1;
        });
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Support phone deleted.',
            data: { phone_id: target.phone_id, deleted: true },
          },
        });
      }
    }

    return route.fallback();
  });
}

for (const width of [1536, 390]) {
  test(`admin adds, edits, and deletes customer support phones without + requirement at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1024 });
    await portalFixture(page, 'Admin');
    await mountSupportPhonesApi(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await login(page);
    if (width === 390) {
      await page.getByRole('button', { name: 'فتح القائمة' }).click();
    }
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'أرقام خدمة العملاء', exact: true })
      .click();

    await expect(
      page.getByRole('heading', { name: 'أرقام خدمة العملاء', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('تظهر الأرقام المضافة بشكل فوري في التطبيق للعملاء.'),
    ).toBeVisible();
    await expect(page.getByText('لم تُضَف أرقام خدمة عملاء بعد')).toBeVisible();

    // Removed active/hidden filter bar & active stat card must not exist
    await expect(page.getByText('المفعّلة في التطبيق')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /المخفية/ })).toHaveCount(0);

    // Add WhatsApp support phone WITHOUT leading '+'
    await page
      .getByRole('button', { name: 'إضافة أول رقم', exact: true })
      .click();
    const modal = page.getByRole('dialog', {
      name: 'إضافة رقم خدمة عملاء جديد',
    });
    await expect(modal.getByLabel(/ساعات العمل/)).toHaveCount(0);
    await expect(modal.getByLabel(/إظهار الرقم للعملاء/)).toHaveCount(0);

    await modal
      .getByLabel('اسم الرقم / القسم', { exact: true })
      .fill('خدمة العملاء الرئيسية');
    await modal.getByLabel('رقم الهاتف', { exact: true }).fill('01001234567');
    await modal.getByLabel(/يدعم التواصل عبر واتساب/).check();
    await modal
      .getByRole('button', { name: 'إضافة الرقم', exact: true })
      .click();

    await expect(
      page.getByRole('heading', { name: 'خدمة العملاء الرئيسية', level: 3 }),
    ).toBeVisible();
    await expect(page.getByText('01001234567')).toBeVisible();
    await expect(page.getByText('يدعم واتساب')).toBeVisible();

    // Removed card metadata/controls must not appear
    await expect(page.getByText(/آخر تحديث/)).toHaveCount(0);
    await expect(page.getByText('مفعّل', { exact: true })).toHaveCount(0);
    await expect(page.getByText('مخفي', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'إخفاء', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'تفعيل', exact: true }),
    ).toHaveCount(0);

    await page.screenshot({
      path: join(tmpdir(), `akeela-support-phones-${width}.png`),
      animations: 'disabled',
    });

    // Edit label and phone number WITHOUT '+'
    await page.getByRole('button', { name: 'تعديل', exact: true }).click();
    const editModal = page.getByRole('dialog', {
      name: 'تعديل رقم خدمة العملاء',
    });
    await editModal
      .getByLabel('اسم الرقم / القسم', { exact: true })
      .fill('دعم الطلبات');
    await editModal
      .getByLabel('رقم الهاتف', { exact: true })
      .fill('01122334455');
    await editModal
      .getByRole('button', { name: 'حفظ التعديلات', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'دعم الطلبات', level: 3 }),
    ).toBeVisible();
    await expect(page.getByText('01122334455')).toBeVisible();

    // Delete
    await page
      .getByRole('button', { name: 'حذف دعم الطلبات', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'تأكيد حذف رقم خدمة العملاء' })
      .getByRole('button', { name: 'تأكيد الحذف', exact: true })
      .click();
    await expect(page.getByText('لم تُضَف أرقام خدمة عملاء بعد')).toBeVisible();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}
