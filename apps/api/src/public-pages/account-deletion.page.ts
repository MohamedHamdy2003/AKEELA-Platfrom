import { randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';

function renderAccountDeletionHtml(nonce: string, initialLang: 'ar' | 'en') {
  const isEn = initialLang === 'en';
  const dir = isEn ? 'ltr' : 'rtl';
  return `<!doctype html>
<html lang="${initialLang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>AKEELA (أكيلة) — Account Deletion / حذف الحساب</title>
  <style nonce="${nonce}">
    :root {
      --bg: #f4faf7;
      --surface: #ffffff;
      --primary: #008657;
      --primary-hover: #006d47;
      --danger: #b91c1c;
      --danger-hover: #991b1b;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --ok-soft: #ecfdf5;
      --ok-border: #a7f3d0;
      --text: #142a22;
      --muted: #526960;
      --border: #d5e6dd;
      --radius: 16px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.65;
      padding: 24px 16px 48px;
    }
    .shell {
      max-width: 720px;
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
      font-size: 20px;
      color: var(--primary);
      letter-spacing: 0.02em;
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
    .lang-switch {
      display: inline-flex;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 3px;
      gap: 4px;
    }
    .lang-switch button {
      border: 0;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 7px;
      cursor: pointer;
    }
    .lang-switch button[aria-pressed="true"] {
      background: var(--primary);
      color: #fff;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 24px;
      box-shadow: 0 6px 24px rgba(16, 48, 36, 0.05);
    }
    h1 {
      margin: 0 0 8px;
      font-size: 24px;
      line-height: 1.35;
    }
    h2 {
      margin: 0 0 10px;
      font-size: 17px;
      line-height: 1.4;
    }
    p { margin: 0 0 12px; color: var(--muted); font-size: 14.5px; }
    ul {
      margin: 0;
      padding-inline-start: 20px;
      color: var(--muted);
      font-size: 14px;
      display: grid;
      gap: 6px;
    }
    .info-grid {
      display: grid;
      gap: 16px;
    }
    .callout {
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: #f9fdfb;
      font-size: 13.5px;
      color: var(--text);
    }
    .callout p { margin: 6px 0 0; }
    form {
      display: grid;
      gap: 16px;
      margin-top: 8px;
    }
    .field {
      display: grid;
      gap: 6px;
    }
    .field label {
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
    }
    .field input[type="email"],
    .field input[type="password"],
    .field input[type="text"] {
      width: 100%;
      min-height: 44px;
      padding: 10px 14px;
      border: 1px solid var(--border);
      border-radius: 10px;
      font: inherit;
      font-size: 15px;
      background: #fff;
      color: var(--text);
    }
    .field input:focus {
      outline: 2px solid rgba(0, 134, 87, 0.25);
      border-color: var(--primary);
    }
    .password-wrap {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .password-wrap input { flex: 1; }
    .toggle-pw {
      min-height: 44px;
      padding: 0 12px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: #f8fbf9;
      color: var(--muted);
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .check-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      font-size: 13.5px;
      color: var(--text);
      cursor: pointer;
    }
    .check-row input {
      width: 18px;
      height: 18px;
      margin-top: 2px;
      accent-color: var(--danger);
      flex-shrink: 0;
    }
    .submit-btn {
      min-height: 46px;
      padding: 10px 20px;
      border: 0;
      border-radius: 10px;
      background: var(--danger);
      color: #fff;
      font: inherit;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
    }
    .submit-btn:hover:not(:disabled) { background: var(--danger-hover); }
    .submit-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .banner {
      display: none;
      padding: 12px 14px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
    }
    .banner.is-error {
      display: block;
      background: var(--danger-soft);
      border: 1px solid var(--danger-border);
      color: var(--danger);
    }
    .banner.is-success {
      display: block;
      background: var(--ok-soft);
      border: 1px solid var(--ok-border);
      color: var(--primary);
    }
    .footer {
      text-align: center;
      font-size: 12.5px;
      color: var(--muted);
    }
  </style>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>AKEELA · أكيلة</span>
      </div>
      <div class="lang-switch" role="group" aria-label="Language">
        <button type="button" id="btn-ar" aria-pressed="${!isEn}">العربية</button>
        <button type="button" id="btn-en" aria-pressed="${isEn}">English</button>
      </div>
    </header>

    <section class="card">
      <h1 id="t-title"></h1>
      <p id="t-lead"></p>

      <div id="status-banner" class="banner" role="status" aria-live="polite"></div>

      <form id="delete-form" novalidate>
        <div class="field">
          <label for="email" id="t-email-label"></label>
          <input id="email" name="email" type="email" dir="ltr" autocomplete="email" required maxlength="254" placeholder="name@example.com" />
        </div>
        <div class="field">
          <label for="password" id="t-password-label"></label>
          <div class="password-wrap">
            <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128" />
            <button type="button" id="toggle-pw" class="toggle-pw"></button>
          </div>
        </div>
        <label class="check-row">
          <input id="confirm-check" type="checkbox" required />
          <span id="t-confirm"></span>
        </label>
        <button type="submit" id="submit-btn" class="submit-btn"></button>
      </form>
    </section>

    <section class="card info-grid">
      <div>
        <h2 id="t-deleted-title"></h2>
        <ul id="t-deleted-list"></ul>
      </div>
      <div>
        <h2 id="t-retained-title"></h2>
        <p id="t-retained-body"></p>
      </div>
      <div class="callout">
        <strong id="t-inapp-title"></strong>
        <p id="t-inapp-body"></p>
      </div>
    </section>

    <footer class="footer" id="t-footer"></footer>
  </main>

  <script nonce="${nonce}">
    (function () {
      const COPY = {
        ar: {
          dir: 'rtl',
          title: 'حذف حساب عميل أكيلة (AKEELA) نهائيًا',
          lead: 'يمكنك حذف حسابك وبياناتك الشخصية في تطبيق أكيلة مباشرة من هذه الصفحة حتى لو قمت بإزالة التطبيق من جهازك.',
          emailLabel: 'البريد الإلكتروني المسجّل',
          passwordLabel: 'كلمة المرور الحالية',
          show: 'إظهار',
          hide: 'إخفاء',
          confirm: 'أؤكد رغبتي في حذف حسابي نهائيًا وأعلم أن هذا الإجراء فوري ولا يمكن التراجع عنه.',
          submit: 'حذف الحساب نهائيًا',
          submitting: 'جارٍ حذف الحساب…',
          deletedTitle: 'البيانات التي تُحذف فورًا وبشكل نهائي',
          deletedItems: [
            'بيانات الحساب الشخصية: الاسم الكامل، البريد الإلكتروني، رقم الهاتف، وكلمة المرور.',
            'صورة الملف الشخصي المخزّنة على الخادم.',
            'جميع العناوين المحفوظة وسلة التسوق الحالية.',
            'رموز إشعارات الأجهزة (FCM) وجميع جلسات تسجيل الدخول النشطة.',
            'إذا لم تكن لديك طلبات سابقة يُحذف سجل الحساب بالكامل، ويُحرّر بريدك ورقم هاتفك فورًا.'
          ],
          retainedTitle: 'البيانات المحتفظ بها لأغراض المحاسبة والامتثال',
          retainedBody: 'إذا كانت لديك طلبات مكتملة أو ملغاة سابقًا، تُحفظ سجلات المعاملات المالية بشكل مجهول الهوية بالكامل (باسم Deleted Account وبعد مسح البريد والهاتف والصورة نهائيًا) لأغراض تسوية المطاعم والمحاسبة ومنع الاحتيال. لا يمكن حذف الحساب أثناء وجود طلب نشط (قيد الانتظار أو مقبول أو قيد التوصيل) حتى يكتمل أو يُلغى.',
          inAppTitle: 'الحذف من داخل تطبيق الموبايل',
          inAppBody: 'يمكنك أيضًا حذف حسابك مباشرة من تطبيق AKEELA عبر: الحساب ← الإعدادات ← حذف الحساب ← تأكيد كلمة المرور.',
          footer: 'AKEELA (أكيلة) · هذه الصفحة مخصّصة لحسابات العملاء. لإغلاق حسابات المطاعم أو شركات التوصيل يُرجى التواصل مع إدارة المنصة.',
          errFields: 'يرجى إدخال البريد الإلكتروني وكلمة المرور وتحديد مربع التأكيد.',
          errCredentials: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
          errUnverified: 'هذا الحساب لم يؤكّد بريده الإلكتروني بعد. أكّد بريدك أولاً أو تواصل مع الدعم إذا احتجت مساعدة.',
          errInactive: 'هذا الحساب غير نشط أو محذوف بالفعل.',
          errNotCustomer: 'هذه الصفحة مخصّصة لحسابات العملاء فقط. لإغلاق حساب مطعم أو شركة توصيل، تواصل مع إدارة المنصة.',
          errActiveOrder: 'لديك طلب نشط حاليًا. يرجى انتظار اكتمال الطلب أو إلغائه قبل حذف الحساب.',
          errRate: 'محاولات كثيرة جدًا. يرجى الانتظار بضع دقائق ثم المحاولة مجددًا.',
          errGeneric: 'تعذّر إتمام حذف الحساب الآن. يرجى المحاولة مجددًا لاحقًا.',
          success: 'تم حذف حسابك في أكيلة (AKEELA) وجميع بياناتك الشخصية نهائيًا، وتم إنهاء جميع الجلسات.'
        },
        en: {
          dir: 'ltr',
          title: 'Permanently Delete Your AKEELA Customer Account',
          lead: 'You can permanently delete your AKEELA customer account and personal data directly from this web page, even if you have uninstalled the mobile app.',
          emailLabel: 'Registered Email Address',
          passwordLabel: 'Current Password',
          show: 'Show',
          hide: 'Hide',
          confirm: 'I confirm that I want to permanently delete my AKEELA account and understand this action is immediate and irreversible.',
          submit: 'Delete Account Permanently',
          submitting: 'Deleting account…',
          deletedTitle: 'Data Deleted Immediately & Permanently',
          deletedItems: [
            'Account personal details: full name, email address, phone number, and password.',
            'Profile avatar image stored on AKEELA servers.',
            'All saved delivery addresses and active shopping cart.',
            'Push notification device tokens (FCM) and all active login sessions.',
            'If you have no previous orders, your account record is completely removed; your email and phone number are released immediately in all cases.'
          ],
          retainedTitle: 'Data Retained for Accounting & Legal Compliance',
          retainedBody: 'If you have past completed, cancelled, rejected, or failed orders, historical order transaction records are retained in strictly anonymized form ("Deleted Account", with email, phone, and avatar permanently wiped) for restaurant settlement, financial accounting, and fraud prevention. Accounts with active in-progress orders (Pending, Accepted, or Picked Up) cannot be deleted until those orders are completed or cancelled.',
          inAppTitle: 'Delete Directly Inside the Mobile App',
          inAppBody: 'You can also delete your account inside the AKEELA mobile app via: Account → Settings → Delete Account → confirm with your password.',
          footer: 'AKEELA · Self-service deletion applies to Customer accounts. For Restaurant or Delivery Company account closure, please contact platform administration.',
          errFields: 'Please enter your email, password, and check the confirmation box.',
          errCredentials: 'Invalid email or password.',
          errUnverified: 'This account email has not been verified yet. Verify your email first or contact support for assistance.',
          errInactive: 'This account is inactive or has already been deleted.',
          errNotCustomer: 'Self-service deletion is available for Customer accounts only. Contact platform administration for business account closure.',
          errActiveOrder: 'You have an active order in progress. Please complete or cancel it before deleting your account.',
          errRate: 'Too many requests. Please wait a few minutes and try again.',
          errGeneric: 'Could not complete account deletion right now. Please try again later.',
          success: 'Your AKEELA account and personal data have been permanently deleted, and all sessions have been revoked.'
        }
      };

      let lang = document.documentElement.lang === 'en' ? 'en' : 'ar';
      let busy = false;

      const $ = (id) => document.getElementById(id);
      const banner = $('status-banner');
      const form = $('delete-form');
      const emailEl = $('email');
      const pwEl = $('password');
      const togglePw = $('toggle-pw');
      const checkEl = $('confirm-check');
      const submitBtn = $('submit-btn');

      function setBanner(kind, text) {
        banner.className = 'banner' + (kind ? ' is-' + kind : '');
        banner.textContent = text || '';
      }

      function applyLang(next) {
        lang = next;
        const c = COPY[lang];
        document.documentElement.lang = lang;
        document.documentElement.dir = c.dir;
        $('btn-ar').setAttribute('aria-pressed', String(lang === 'ar'));
        $('btn-en').setAttribute('aria-pressed', String(lang === 'en'));
        $('t-title').textContent = c.title;
        $('t-lead').textContent = c.lead;
        $('t-email-label').textContent = c.emailLabel;
        $('t-password-label').textContent = c.passwordLabel;
        togglePw.textContent = pwEl.type === 'password' ? c.show : c.hide;
        $('t-confirm').textContent = c.confirm;
        submitBtn.textContent = busy ? c.submitting : c.submit;
        $('t-deleted-title').textContent = c.deletedTitle;
        const list = $('t-deleted-list');
        list.textContent = '';
        for (const item of c.deletedItems) {
          const li = document.createElement('li');
          li.textContent = item;
          list.appendChild(li);
        }
        $('t-retained-title').textContent = c.retainedTitle;
        $('t-retained-body').textContent = c.retainedBody;
        $('t-inapp-title').textContent = c.inAppTitle;
        $('t-inapp-body').textContent = c.inAppBody;
        $('t-footer').textContent = c.footer;
      }

      $('btn-ar').addEventListener('click', () => applyLang('ar'));
      $('btn-en').addEventListener('click', () => applyLang('en'));
      togglePw.addEventListener('click', () => {
        pwEl.type = pwEl.type === 'password' ? 'text' : 'password';
        togglePw.textContent = pwEl.type === 'password' ? COPY[lang].show : COPY[lang].hide;
      });

      async function logoutQuietly(token) {
        if (!token) return;
        try {
          await fetch('/api/v1/auth/logout', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token }
          });
        } catch (_) {}
      }

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const c = COPY[lang];
        const email = emailEl.value.trim();
        const password = pwEl.value;
        if (!email || !password || !checkEl.checked) {
          setBanner('error', c.errFields);
          return;
        }
        busy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = c.submitting;
        setBanner('', '');
        let accessToken = '';
        try {
          const loginRes = await fetch('/api/v1/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
          });
          const loginBody = await loginRes.json().catch(() => ({}));
          if (!loginRes.ok) {
            const code = loginBody && loginBody.error && loginBody.error.code;
            if (loginRes.status === 429) setBanner('error', c.errRate);
            else if (code === 'EMAIL_NOT_VERIFIED') setBanner('error', c.errUnverified);
            else if (loginRes.status === 403) setBanner('error', c.errInactive);
            else if (loginRes.status === 401 || loginRes.status === 422) setBanner('error', c.errCredentials);
            else setBanner('error', c.errGeneric);
            return;
          }
          accessToken = (loginBody.data && loginBody.data.tokens && loginBody.data.tokens.access_token) || '';
          const role = loginBody.data && loginBody.data.user && loginBody.data.user.role;
          if (role !== 'Customer') {
            await logoutQuietly(accessToken);
            setBanner('error', c.errNotCustomer);
            return;
          }
          const delRes = await fetch('/api/v1/me', {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + accessToken
            },
            body: JSON.stringify({ password })
          });
          const delBody = await delRes.json().catch(() => ({}));
          if (!delRes.ok) {
            await logoutQuietly(accessToken);
            const code = delBody && delBody.error && delBody.error.code;
            if (code === 'ACTIVE_ORDER_EXISTS') setBanner('error', c.errActiveOrder);
            else if (delRes.status === 429) setBanner('error', c.errRate);
            else if (delRes.status === 403) setBanner('error', c.errNotCustomer);
            else setBanner('error', c.errGeneric);
            return;
          }
          form.reset();
          pwEl.type = 'password';
          togglePw.textContent = c.show;
          setBanner('success', c.success);
        } catch (_) {
          await logoutQuietly(accessToken);
          setBanner('error', COPY[lang].errGeneric);
        } finally {
          busy = false;
          submitBtn.disabled = false;
          submitBtn.textContent = COPY[lang].submit;
        }
      });

      applyLang(lang);
    })();
  </script>
</body>
</html>`;
}

export function registerAccountDeletionPage(expressApp: Express): void {
  expressApp.get(
    ['/account-deletion', '/account-deletion/'],
    (req: Request, res: Response) => {
      const nonce = randomBytes(16).toString('base64');
      const initialLang = req.query.lang === 'en' ? 'en' : 'ar';
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      );
      res.status(200).send(renderAccountDeletionHtml(nonce, initialLang));
    },
  );
}
