import { test, expect, type Page } from '@playwright/test';
import {
  portalFixture,
  login,
} from '../../../../packages/portal/test/browser-fixtures';

interface MockSection {
  section_id: string;
  policy_id: string;
  title: string;
  content: string;
  display_order: number;
  created_at: string;
  updated_at: string;
}

interface MockPolicy {
  policy_id: string;
  slug: string;
  category: 'legal' | 'operational';
  title: string;
  summary: string;
  display_order: number;
  version: number;
  is_active: boolean;
  is_system: boolean;
  public_url: string;
  created_at: string;
  updated_at: string;
  sections: MockSection[];
}

async function mountPoliciesApi(page: Page) {
  const now = '2026-12-11T12:00:00.000+02:00';
  let nextPolicyId = 10;
  let nextSectionId = 100;

  const store: MockPolicy[] = [
    {
      policy_id: '1',
      slug: 'privacy-policy',
      category: 'legal',
      title: 'سياسة الخصوصية',
      summary: 'توضّح بيانات المستخدم وحقوقه وأذونات التطبيق.',
      display_order: 1,
      version: 1,
      is_active: true,
      is_system: true,
      public_url: 'https://api.akeelaonline.tech/legal/privacy-policy',
      created_at: now,
      updated_at: now,
      sections: [
        {
          section_id: '11',
          policy_id: '1',
          title: 'البيانات التي نجمعها',
          content: 'نجمع فقط البيانات الضرورية.\n- الاسم الكامل\n- رقم الهاتف',
          display_order: 1,
          created_at: now,
          updated_at: now,
        },
        {
          section_id: '12',
          policy_id: '1',
          title: 'أذونات التطبيق',
          content: 'يُطلب الموقع أثناء الاستخدام فقط.',
          display_order: 2,
          created_at: now,
          updated_at: now,
        },
      ],
    },
    {
      policy_id: '2',
      slug: 'delivery-policy',
      category: 'operational',
      title: 'سياسة التوصيل',
      summary: 'توضّح رسوم التوصيل ومراحل التسليم.',
      display_order: 2,
      version: 1,
      is_active: true,
      is_system: false,
      public_url: 'https://api.akeelaonline.tech/legal/delivery-policy',
      created_at: now,
      updated_at: now,
      sections: [
        {
          section_id: '21',
          policy_id: '2',
          title: 'رسوم التوصيل',
          content: 'رسوم التوصيل الموحدة 30.00 جنيه مصري.',
          display_order: 1,
          created_at: now,
          updated_at: now,
        },
      ],
    },
  ];

  const summarize = (p: MockPolicy) => ({
    policy_id: p.policy_id,
    slug: p.slug,
    category: p.category,
    title: p.title,
    summary: p.summary,
    display_order: p.display_order,
    version: p.version,
    is_active: p.is_active,
    is_system: p.is_system,
    sections_count: p.sections.length,
    public_url: p.public_url,
    created_at: p.created_at,
    updated_at: p.updated_at,
  });

  await page.route('**/api/v1/admin/policies**', async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const rel = url.pathname.replace(/^.*\/admin\/policies/, '');

    if (rel === '' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          success: true,
          message: 'Policies returned.',
          data: [...store]
            .sort((a, b) => a.display_order - b.display_order)
            .map(summarize),
        },
      });
    }

    if (rel === '' && method === 'POST') {
      const body = req.postDataJSON() as {
        slug: string;
        category: 'legal' | 'operational';
        title: string;
        summary: string;
        is_active?: boolean;
        sections?: Array<{ title: string; content: string }>;
      };
      const id = String(nextPolicyId++);
      const created: MockPolicy = {
        policy_id: id,
        slug: body.slug,
        category: body.category,
        title: body.title,
        summary: body.summary,
        display_order: store.length + 1,
        version: 1,
        is_active: body.is_active ?? true,
        is_system: false,
        public_url: `https://api.akeelaonline.tech/legal/${body.slug}`,
        created_at: now,
        updated_at: now,
        sections: (body.sections ?? []).map((s, idx) => ({
          section_id: String(nextSectionId++),
          policy_id: id,
          title: s.title,
          content: s.content,
          display_order: idx + 1,
          created_at: now,
          updated_at: now,
        })),
      };
      store.push(created);
      return route.fulfill({
        status: 201,
        json: {
          success: true,
          message: 'Policy created.',
          data: { ...summarize(created), sections: created.sections },
        },
      });
    }

    const sectionMatch = rel.match(/^\/(\d+)\/sections(?:\/(\d+))?$/);
    if (sectionMatch) {
      const policy = store.find((p) => p.policy_id === sectionMatch[1]);
      if (!policy) {
        return route.fulfill({
          status: 404,
          json: {
            success: false,
            message: 'Policy not found.',
            error: { code: 'NOT_FOUND' },
          },
        });
      }
      if (!sectionMatch[2] && method === 'POST') {
        const body = req.postDataJSON() as { title: string; content: string };
        const section: MockSection = {
          section_id: String(nextSectionId++),
          policy_id: policy.policy_id,
          title: body.title,
          content: body.content,
          display_order: policy.sections.length + 1,
          created_at: now,
          updated_at: now,
        };
        policy.sections.push(section);
        policy.version += 1;
        return route.fulfill({
          status: 201,
          json: { success: true, message: 'Clause added.', data: section },
        });
      }
      const sectionIdx = policy.sections.findIndex(
        (s) => s.section_id === sectionMatch[2],
      );
      if (sectionIdx === -1) {
        return route.fulfill({
          status: 404,
          json: {
            success: false,
            message: 'Clause not found.',
            error: { code: 'NOT_FOUND' },
          },
        });
      }
      if (method === 'PATCH') {
        const body = req.postDataJSON() as Partial<MockSection>;
        const target = policy.sections[sectionIdx]!;
        if (body.title !== undefined) target.title = body.title;
        if (body.content !== undefined) target.content = body.content;
        if (body.display_order !== undefined) {
          policy.sections.splice(sectionIdx, 1);
          policy.sections.splice(body.display_order - 1, 0, target);
          policy.sections.forEach((s, i) => {
            s.display_order = i + 1;
          });
        }
        policy.version += 1;
        return route.fulfill({
          status: 200,
          json: { success: true, message: 'Clause updated.', data: target },
        });
      }
      if (method === 'DELETE') {
        const [removed] = policy.sections.splice(sectionIdx, 1);
        policy.sections.forEach((s, i) => {
          s.display_order = i + 1;
        });
        policy.version += 1;
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Clause deleted.',
            data: {
              section_id: removed!.section_id,
              policy_id: policy.policy_id,
              deleted: true,
            },
          },
        });
      }
    }

    const policyMatch = rel.match(/^\/(\d+)$/);
    if (policyMatch) {
      const idx = store.findIndex((p) => p.policy_id === policyMatch[1]);
      if (idx === -1) {
        return route.fulfill({
          status: 404,
          json: {
            success: false,
            message: 'Policy not found.',
            error: { code: 'NOT_FOUND' },
          },
        });
      }
      const policy = store[idx]!;
      if (method === 'GET') {
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Policy returned.',
            data: { ...summarize(policy), sections: policy.sections },
          },
        });
      }
      if (method === 'PATCH') {
        const body = req.postDataJSON() as Partial<MockPolicy>;
        if (body.title !== undefined) policy.title = body.title;
        if (body.summary !== undefined) policy.summary = body.summary;
        if (body.category !== undefined) policy.category = body.category;
        if (body.is_active !== undefined) policy.is_active = body.is_active;
        policy.version += 1;
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Policy updated.',
            data: { ...summarize(policy), sections: policy.sections },
          },
        });
      }
      if (method === 'DELETE') {
        store.splice(idx, 1);
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            message: 'Policy deleted.',
            data: { policy_id: policy.policy_id, deleted: true },
          },
        });
      }
    }

    return route.fallback();
  });
}

for (const width of [1536, 390]) {
  test(`admin manages policies, structured clauses, store links, and custom CRUD at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1024 });
    await portalFixture(page, 'Admin');
    await mountPoliciesApi(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await login(page);
    if (width === 390) {
      await page.getByRole('button', { name: 'فتح القائمة' }).click();
    }
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'السياسات والقواعد', exact: true })
      .click();

    await expect(
      page.getByRole('heading', { name: 'السياسات والقواعد', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('روابط الامتثال الجاهزة لـ Google Play وApp Store'),
    ).toBeVisible();

    // System policy is selected initially with formatted bullet list & no delete button
    await expect(
      page.getByRole('heading', { name: 'سياسة الخصوصية', level: 2 }),
    ).toBeVisible();
    await expect(page.getByText('الاسم الكامل')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'حذف السياسة', exact: true }),
    ).toHaveCount(0);

    // Add a clause to Privacy Policy
    await page
      .getByRole('button', { name: 'إضافة بند جديد', exact: true })
      .click();
    const clauseDialog = page.getByRole('dialog', { name: 'إضافة بند جديد' });
    await clauseDialog
      .getByLabel('عنوان البند', { exact: true })
      .fill('بيانات التواصل');
    await clauseDialog
      .getByLabel('نص البند', { exact: true })
      .fill('يمكنك التواصل مع مسؤول الخصوصية عبر البريد الرسمي.');
    await clauseDialog
      .getByRole('button', { name: 'إضافة البند', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'بيانات التواصل', level: 4 }),
    ).toBeVisible();

    // Create a new custom operational policy and then delete it
    await page
      .getByRole('button', { name: 'إضافة سياسة جديدة', exact: true })
      .click();
    const createDialog = page.getByRole('dialog', {
      name: 'إضافة سياسة جديدة',
    });
    await createDialog
      .getByLabel('عنوان السياسة', { exact: true })
      .fill('سياسة نقاط الولاء');
    await createDialog
      .getByLabel('المعرّف البرمجي (Slug)', { exact: true })
      .fill('loyalty-policy');
    await createDialog
      .getByLabel('وصف مختصر للسياسة', { exact: true })
      .fill('قواعد اكتساب واستبدال النقاط على الطلبات.');
    await createDialog
      .getByLabel('عنوان البند الأول', { exact: true })
      .fill('كسب النقاط');
    await createDialog
      .getByLabel('نص البند الأول', { exact: true })
      .fill('يكتسب العميل نقاطًا بعد كل طلب مكتمل التسليم.');
    await createDialog
      .getByRole('button', { name: 'إنشاء السياسة', exact: true })
      .click();

    await expect(
      page.getByRole('heading', { name: 'سياسة نقاط الولاء', level: 2 }),
    ).toBeVisible();
    await expect(
      page.getByText('loyalty-policy', { exact: true }),
    ).toBeVisible();

    // Delete custom policy
    await page
      .getByRole('button', { name: 'حذف السياسة', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'تأكيد حذف السياسة' })
      .getByRole('button', { name: 'تأكيد الحذف', exact: true })
      .click();
    await expect(
      page.getByText('تم حذف السياسة «سياسة نقاط الولاء» نهائيًا.'),
    ).toBeVisible();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}
