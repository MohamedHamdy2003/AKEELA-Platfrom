import { randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { FixedWindowRateLimiter } from '../common/http/fixed-window-rate-limiter';
import { POLICY_SLUG_PATTERN } from '../modules/policies/policies.dto';
import type {
  PoliciesService,
  PolicyDetailView,
  PolicySummaryView,
} from '../modules/policies/policies.service';

const legalPageLimiter = new FixedWindowRateLimiter(10_000);
const PAGE_LIMIT_PER_MINUTE = 60;
const PAGE_WINDOW_MS = 60_000;

const cairoDateFormatter = new Intl.DateTimeFormat('ar-EG', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'Africa/Cairo',
});

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatArabicDate(date: Date | string): string {
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return '—';
  return cairoDateFormatter.format(parsed);
}

function categoryBadge(category: 'legal' | 'operational'): string {
  return category === 'legal' ? 'مستند قانوني' : 'سياسة تشغيلية';
}

export function renderPolicyContentHtml(content: string): string {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const parts: string[] = [];
  let listItems: string[] = [];

  const flushList = () => {
    if (!listItems.length) return;
    parts.push(
      `<ul>${listItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`,
    );
    listItems = [];
  };

  for (const line of lines) {
    if (/^[-•*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-•*]\s+/, '').trim());
    } else {
      flushList();
      parts.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  flushList();
  return parts.join('\n');
}

function baseStyles(nonce: string): string {
  return `<style nonce="${nonce}">
    :root {
      --bg: #f4faf7;
      --surface: #ffffff;
      --primary: #008657;
      --primary-soft: #ecfdf5;
      --primary-border: #a7f3d0;
      --ink: #132a22;
      --muted: #50665e;
      --border: #d7e5dd;
      --radius: 16px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.75;
      padding: 24px 16px 56px;
    }
    .shell {
      max-width: 820px;
      margin: 0 auto;
      display: grid;
      gap: 20px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-weight: 800;
      font-size: 19px;
      color: var(--primary);
      text-decoration: none;
    }
    .brand-mark {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      background: var(--primary);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 800;
    }
    .nav-links {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }
    .nav-links a {
      text-decoration: none;
      color: var(--primary);
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 6px 12px;
      border-radius: 10px;
      font-size: 13.5px;
      font-weight: 600;
    }
    .nav-links a:hover {
      background: var(--primary-soft);
      border-color: var(--primary-border);
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 26px;
      box-shadow: 0 6px 24px rgba(16, 48, 36, 0.05);
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-bottom: 12px;
      font-size: 13px;
      color: var(--muted);
    }
    .pill {
      display: inline-flex;
      align-items: center;
      padding: 3px 10px;
      border-radius: 999px;
      background: var(--primary-soft);
      border: 1px solid var(--primary-border);
      color: var(--primary);
      font-weight: 700;
      font-size: 12.5px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 26px;
      line-height: 1.35;
    }
    h2 {
      margin: 0 0 10px;
      font-size: 18px;
      line-height: 1.45;
      color: var(--ink);
    }
    p {
      margin: 0 0 12px;
      color: var(--muted);
      font-size: 15px;
    }
    p:last-child { margin-bottom: 0; }
    ul {
      margin: 0 0 12px;
      padding-inline-start: 22px;
      color: var(--muted);
      font-size: 14.5px;
      display: grid;
      gap: 6px;
    }
    ul:last-child { margin-bottom: 0; }
    .toc {
      display: grid;
      gap: 6px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .toc a {
      color: var(--primary);
      text-decoration: none;
      font-size: 14px;
      font-weight: 600;
    }
    .toc a:hover { text-decoration: underline; }
    .clause-list {
      display: grid;
      gap: 16px;
    }
    .clause {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 22px 24px;
      box-shadow: 0 4px 16px rgba(16, 48, 36, 0.03);
    }
    .clause-head {
      display: flex;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 10px;
    }
    .clause-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 28px;
      height: 28px;
      border-radius: 8px;
      background: var(--primary-soft);
      color: var(--primary);
      font-size: 13.5px;
      font-weight: 800;
      flex-shrink: 0;
    }
    .policy-grid {
      display: grid;
      gap: 14px;
    }
    .policy-link {
      display: block;
      text-decoration: none;
      color: inherit;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px 22px;
      transition: border-color 140ms ease, transform 140ms ease;
    }
    .policy-link:hover {
      border-color: var(--primary);
      transform: translateY(-1px);
    }
    .policy-link h2 {
      color: var(--primary);
      margin-bottom: 6px;
    }
    .group-title {
      margin: 8px 0 0;
      font-size: 16px;
      color: var(--ink);
    }
    .callout {
      background: #f9fdfb;
      border: 1px solid var(--primary-border);
      border-radius: 14px;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }
    .callout a {
      text-decoration: none;
      background: var(--primary);
      color: #fff;
      padding: 8px 16px;
      border-radius: 10px;
      font-size: 13.5px;
      font-weight: 700;
      white-space: nowrap;
    }
    .footer {
      text-align: center;
      font-size: 13px;
      color: var(--muted);
      margin-top: 8px;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .nav-links, .callout { display: none; }
      .card, .clause { box-shadow: none; break-inside: avoid; }
    }
  </style>`;
}

export function renderLegalIndexHtml(
  nonce: string,
  policies: PolicySummaryView[],
): string {
  const legal = policies.filter((p) => p.category === 'legal');
  const operational = policies.filter((p) => p.category === 'operational');

  const renderGroup = (title: string, items: PolicySummaryView[]) => {
    if (!items.length) return '';
    return `<h2 class="group-title">${escapeHtml(title)}</h2>
      <div class="policy-grid">
        ${items
          .map(
            (
              item,
            ) => `<a class="policy-link" href="/legal/${escapeHtml(item.slug)}">
          <div class="meta-row">
            <span class="pill">${escapeHtml(categoryBadge(item.category))}</span>
            <span>الإصدار ${item.version}</span>
            <span>·</span>
            <span>${item.sections_count} بنود</span>
            <span>·</span>
            <span>آخر تحديث: ${escapeHtml(formatArabicDate(item.updated_at))}</span>
          </div>
          <h2>${escapeHtml(item.title)}</h2>
          <p>${escapeHtml(item.summary)}</p>
        </a>`,
          )
          .join('\n')}
      </div>`;
  };

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AKEELA (أكيلة) — القواعد والسياسات القانونية</title>
  ${baseStyles(nonce)}
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="/legal">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>AKEELA · أكيلة</span>
      </a>
      <nav class="nav-links" aria-label="روابط سريعة">
        <a href="/account-deletion">حذف الحساب</a>
      </nav>
    </header>
    <section class="card">
      <h1>القواعد والسياسات القانونية والتشغيلية</h1>
      <p>مركز الشفافية الرسمي لمنصة أكيلة (AKEELA). يمكنك الاطلاع هنا على أحدث إصدار من سياسة الخصوصية والشروط والأحكام وسياسات التوصيل والدفع والإلغاء وحذف الحساب.</p>
    </section>
    ${renderGroup('المستندات القانونية الأساسية', legal)}
    ${renderGroup('السياسات التشغيلية', operational)}
    <div class="callout">
      <div>
        <strong>هل ترغب في حذف حسابك وبياناتك الشخصية؟</strong>
        <p>يمكنك تنفيذ طلب الحذف النهائي مباشرة من صفحة حذف الحساب الرسمية.</p>
      </div>
      <a href="/account-deletion">الانتقال إلى حذف الحساب</a>
    </div>
    <footer class="footer">AKEELA (أكيلة) · جميع الحقوق محفوظة · جمهورية مصر العربية</footer>
  </main>
</body>
</html>`;
}

export function renderLegalDetailHtml(
  nonce: string,
  policy: PolicyDetailView,
): string {
  const showDeletionCallout =
    policy.slug === 'privacy-policy' ||
    policy.slug === 'account-deletion-policy';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(policy.title)} — AKEELA (أكيلة)</title>
  ${baseStyles(nonce)}
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="/legal">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>AKEELA · أكيلة</span>
      </a>
      <nav class="nav-links" aria-label="روابط سريعة">
        <a href="/legal">جميع السياسات</a>
        <a href="/account-deletion">حذف الحساب</a>
      </nav>
    </header>

    <section class="card">
      <div class="meta-row">
        <span class="pill">${escapeHtml(categoryBadge(policy.category))}</span>
        <span>الإصدار ${policy.version}</span>
        <span>·</span>
        <span>آخر تحديث: ${escapeHtml(formatArabicDate(policy.updated_at))}</span>
      </div>
      <h1>${escapeHtml(policy.title)}</h1>
      <p>${escapeHtml(policy.summary)}</p>
    </section>

    ${
      policy.sections.length > 1
        ? `<section class="card">
      <h2>فهرس البنود</h2>
      <ol class="toc">
        ${policy.sections
          .map(
            (section, idx) =>
              `<li><a href="#clause-${idx + 1}">${idx + 1}. ${escapeHtml(section.title)}</a></li>`,
          )
          .join('\n')}
      </ol>
    </section>`
        : ''
    }

    <div class="clause-list">
      ${policy.sections
        .map(
          (section, idx) => `<article class="clause" id="clause-${idx + 1}">
        <div class="clause-head">
          <span class="clause-num">${idx + 1}</span>
          <h2>${escapeHtml(section.title)}</h2>
        </div>
        ${renderPolicyContentHtml(section.content)}
      </article>`,
        )
        .join('\n')}
    </div>

    ${
      showDeletionCallout
        ? `<div class="callout">
      <div>
        <strong>طلب حذف الحساب والبيانات الشخصية</strong>
        <p>يمكنك حذف حسابك في أكيلة نهائيًا في أي وقت عبر الرابط الرسمي المخصّص.</p>
      </div>
      <a href="/account-deletion">فتح صفحة حذف الحساب</a>
    </div>`
        : ''
    }

    <footer class="footer">AKEELA (أكيلة) · الوثيقة الرسمية المنشورة على akeelaonline.tech</footer>
  </main>
</body>
</html>`;
}

function renderNotFoundHtml(nonce: string): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>الصفحة غير موجودة — AKEELA (أكيلة)</title>
  ${baseStyles(nonce)}
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="/legal">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>AKEELA · أكيلة</span>
      </a>
    </header>
    <section class="card">
      <h1>هذه السياسة غير متاحة حاليًا</h1>
      <p>الرابط المطلوب غير موجود أو لم يعد منشورًا. يمكنك تصفح جميع السياسات المعتمدة من مركز الشفافية.</p>
      <div class="nav-links">
        <a href="/legal">عرض جميع السياسات</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function renderUnavailableHtml(nonce: string): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>الخدمة غير متاحة مؤقتًا — AKEELA (أكيلة)</title>
  ${baseStyles(nonce)}
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="/legal">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>AKEELA · أكيلة</span>
      </a>
    </header>
    <section class="card">
      <h1>الخدمة غير متاحة مؤقتًا</h1>
      <p>تعذّر تحميل هذه الصفحة في الوقت الحالي. يُرجى المحاولة مجددًا بعد قليل.</p>
      <div class="nav-links">
        <a href="/legal">إعادة المحاولة</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function applySecurityHeaders(
  res: Response,
  nonce: string,
  cacheControl: string,
): void {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'`,
  );
}

function checkRateLimit(req: Request, res: Response): boolean {
  if (process.env.NODE_ENV === 'test') return true;
  const rate = legalPageLimiter.consume(
    req.ip || 'unknown',
    PAGE_LIMIT_PER_MINUTE,
    PAGE_WINDOW_MS,
  );
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds));
    res.status(429).send('Too many requests. Please try again shortly.');
    return false;
  }
  return true;
}

export function registerLegalPages(
  expressApp: Express,
  policies: PoliciesService,
): void {
  const servePolicy = async (
    slug: string,
    req: Request,
    res: Response,
  ): Promise<void> => {
    if (!checkRateLimit(req, res)) return;
    const nonce = randomBytes(16).toString('base64');
    if (!POLICY_SLUG_PATTERN.test(slug) || slug.length > 80) {
      applySecurityHeaders(res, nonce, 'no-store');
      res.status(404).send(renderNotFoundHtml(nonce));
      return;
    }
    try {
      const policy = await policies.findPublicBySlug(slug);
      if (!policy) {
        applySecurityHeaders(res, nonce, 'no-store');
        res.status(404).send(renderNotFoundHtml(nonce));
        return;
      }
      applySecurityHeaders(
        res,
        nonce,
        'public, max-age=60, stale-while-revalidate=120',
      );
      res.status(200).send(renderLegalDetailHtml(nonce, policy));
    } catch {
      applySecurityHeaders(res, nonce, 'no-store');
      res.status(503).send(renderUnavailableHtml(nonce));
    }
  };

  expressApp.get(['/legal', '/legal/'], async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    const nonce = randomBytes(16).toString('base64');
    try {
      const list = await policies.listPublic();
      applySecurityHeaders(
        res,
        nonce,
        'public, max-age=60, stale-while-revalidate=120',
      );
      res.status(200).send(renderLegalIndexHtml(nonce, list));
    } catch {
      applySecurityHeaders(res, nonce, 'no-store');
      res.status(503).send(renderUnavailableHtml(nonce));
    }
  });

  expressApp.get(
    ['/privacy-policy', '/privacy-policy/'],
    (req: Request, res: Response) => {
      void servePolicy('privacy-policy', req, res);
    },
  );

  expressApp.get(['/terms', '/terms/'], (req: Request, res: Response) => {
    void servePolicy('terms-and-conditions', req, res);
  });

  expressApp.get(
    ['/legal/:slug', '/legal/:slug/'],
    (req: Request, res: Response) => {
      const rawSlug = String(req.params.slug ?? '')
        .trim()
        .toLowerCase();
      void servePolicy(rawSlug, req, res);
    },
  );
}
