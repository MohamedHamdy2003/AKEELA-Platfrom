import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DEFAULT_POLICIES } from '../src/modules/policies/default-policies';
import {
  CreatePolicyDto,
  CreatePolicySectionDto,
  ListPublicPoliciesQuery,
  POLICY_SLUG_PATTERN,
  UpdatePolicyDto,
  UpdatePolicySectionDto,
} from '../src/modules/policies/policies.dto';
import {
  renderLegalDetailHtml,
  renderLegalIndexHtml,
  renderPolicyContentHtml,
} from '../src/public-pages/legal.page';

test('DEFAULT_POLICIES seeds six store-compliant Arabic policies matching AKEELA behavior', () => {
  assert.equal(DEFAULT_POLICIES.length, 6);
  const slugs = DEFAULT_POLICIES.map((p) => p.slug);
  assert.deepEqual(slugs, [
    'privacy-policy',
    'terms-and-conditions',
    'account-deletion-policy',
    'cancellation-refund-policy',
    'delivery-policy',
    'payment-policy',
  ]);
  for (const policy of DEFAULT_POLICIES) {
    assert.match(policy.slug, POLICY_SLUG_PATTERN);
    assert.ok(policy.title.trim().length >= 4);
    assert.ok(policy.summary.trim().length >= 20);
    assert.ok(policy.sections.length >= 5, `${policy.slug} needs clauses`);
    for (const section of policy.sections) {
      assert.ok(section.title.trim().length >= 4);
      assert.ok(section.content.trim().length >= 30);
    }
  }

  const legalSystemSlugs = DEFAULT_POLICIES.filter((p) => p.is_system).map(
    (p) => p.slug,
  );
  assert.deepEqual(legalSystemSlugs, [
    'privacy-policy',
    'terms-and-conditions',
    'account-deletion-policy',
  ]);

  const privacyText = DEFAULT_POLICIES.find((p) => p.slug === 'privacy-policy')!
    .sections.map((s) => `${s.title}\n${s.content}`)
    .join('\n');
  assert.ok(privacyText.includes('Firebase Cloud Messaging'));
  assert.ok(privacyText.includes('account-deletion'));
  assert.ok(privacyText.includes('scrypt'));

  const deliveryText = DEFAULT_POLICIES.find(
    (p) => p.slug === 'delivery-policy',
  )!
    .sections.map((s) => s.content)
    .join('\n');
  assert.ok(deliveryText.includes('30.00'));
  assert.ok(deliveryText.includes('90'));

  const paymentText = DEFAULT_POLICIES.find((p) => p.slug === 'payment-policy')!
    .sections.map((s) => s.content)
    .join('\n');
  assert.ok(paymentText.includes('Cash on Delivery'));
});

test('Policies DTOs enforce strict slug format, lengths, and boolean query parsing', async () => {
  const valid = plainToInstance(CreatePolicyDto, {
    slug: '  Loyalty-Policy  ',
    category: 'operational',
    title: '  سياسة نقاط الولاء  ',
    summary: 'توضّح قواعد اكتساب واستبدال النقاط.',
    sections: [
      {
        title: 'آلية الاكتساب',
        content: 'يكتسب العميل نقاط ولاء تلقائيًا بعد اكتمال تسليم الطلب.',
      },
    ],
  });
  assert.equal(valid.slug, 'loyalty-policy');
  assert.equal((await validate(valid)).length, 0);

  const badSlug = plainToInstance(CreatePolicyDto, {
    slug: 'invalid slug!!',
    category: 'operational',
    title: 'عنوان',
    summary: 'وصف مختصر للسياسة الجديدة.',
  });
  const badSlugErrors = await validate(badSlug);
  assert.ok(badSlugErrors.some((e) => e.property === 'slug'));

  const shortClause = plainToInstance(CreatePolicySectionDto, {
    title: 'ق',
    content: 'قصير',
  });
  const clauseErrors = await validate(shortClause);
  assert.equal(clauseErrors.length, 2);

  const query = plainToInstance(ListPublicPoliciesQuery, {
    category: 'legal',
    include_sections: 'true',
  });
  assert.equal(query.include_sections, true);
  assert.equal((await validate(query)).length, 0);

  const invalidQuery = plainToInstance(ListPublicPoliciesQuery, {
    category: 'unknown',
    include_sections: 'yes',
  });
  assert.equal((await validate(invalidQuery)).length, 2);

  const nullUpdatePolicy = plainToInstance(UpdatePolicyDto, {
    title: null,
    display_order: null,
    is_active: null,
  });
  const nullPolicyErrs = await validate(nullUpdatePolicy);
  assert.equal(nullPolicyErrs.length, 3);

  const nullUpdateSection = plainToInstance(UpdatePolicySectionDto, {
    title: null,
    content: null,
    display_order: null,
  });
  const nullSectionErrs = await validate(nullUpdateSection);
  assert.equal(nullSectionErrs.length, 3);
});

test('Public legal HTML renderers escape XSS, format bullet lists, and include store callouts', () => {
  const renderedBody = renderPolicyContentHtml(
    'فقرة أولى <script>alert(1)</script>\n- بند أول\n- بند ثانٍ\nفقرة ختامية',
  );
  assert.ok(!renderedBody.includes('<script>'));
  assert.ok(renderedBody.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(renderedBody.includes('<ul><li>بند أول</li><li>بند ثانٍ</li></ul>'));

  const detailHtml = renderLegalDetailHtml('test-nonce', {
    policy_id: '1',
    slug: 'privacy-policy',
    category: 'legal',
    title: 'سياسة الخصوصية',
    summary: 'ملخّص السياسة',
    display_order: 1,
    version: 3,
    is_active: true,
    is_system: true,
    sections_count: 1,
    public_url: 'https://api.akeelaonline.tech/legal/privacy-policy',
    created_at: new Date('2026-12-11T10:00:00.000Z'),
    updated_at: new Date('2026-12-11T10:00:00.000Z'),
    sections: [
      {
        section_id: '1',
        policy_id: '1',
        title: 'البند الأول',
        content: '- نقطة أ\n- نقطة ب',
        display_order: 1,
        created_at: new Date('2026-12-11T10:00:00.000Z'),
        updated_at: new Date('2026-12-11T10:00:00.000Z'),
      },
    ],
  });
  assert.ok(detailHtml.includes('nonce="test-nonce"'));
  assert.ok(detailHtml.includes('الإصدار 3'));
  assert.ok(detailHtml.includes('/account-deletion'));

  const indexHtml = renderLegalIndexHtml('idx-nonce', [
    {
      policy_id: '1',
      slug: 'privacy-policy',
      category: 'legal',
      title: 'سياسة الخصوصية',
      summary: 'ملخّص السياسة',
      display_order: 1,
      version: 1,
      is_active: true,
      is_system: true,
      sections_count: 10,
      public_url: 'https://api.akeelaonline.tech/legal/privacy-policy',
      created_at: new Date('2026-12-11T10:00:00.000Z'),
      updated_at: new Date('2026-12-11T10:00:00.000Z'),
    },
  ]);
  assert.ok(indexHtml.includes('/legal/privacy-policy'));
  assert.ok(indexHtml.includes('المستندات القانونية الأساسية'));
});
