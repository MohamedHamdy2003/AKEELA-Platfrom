import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  Headphones,
  MessageCircle,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError } from '@akeela/portal/api';
import { translateFieldReason } from '@akeela/portal/error-messages';
import type { SupportPhone } from '@akeela/portal/models';
import { Failure, Field, Loading, Notice, PageTitle } from '@akeela/portal/ui';
import { api } from '../lib/api';
import './support-phones.css';

function SupportModal({
  open,
  busy,
  title,
  onClose,
  children,
}: {
  open: boolean;
  busy: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className="support-modal"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current && !busy) onClose();
      }}
    >
      <div className="support-modal-inner">
        <div className="support-modal-head">
          <h3>{title}</h3>
          <button
            type="button"
            className="support-icon-btn"
            aria-label="إغلاق"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function SupportPhones() {
  const initialCached = api.readCached<SupportPhone[]>('/admin/support/phones');
  const [phones, setPhones] = useState<SupportPhone[]>(
    () => initialCached?.data ?? [],
  );
  const [loading, setLoading] = useState(() => !initialCached);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState('');

  // Create / Edit modal state
  const [formModal, setFormModal] = useState<
    { mode: 'create' } | { mode: 'edit'; phone: SupportPhone } | null
  >(null);
  const [label, setLabel] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [hasWhatsapp, setHasWhatsapp] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<SupportPhone | null>(null);

  const loadAbortRef = useRef<AbortController | null>(null);

  const loadPhones = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    if (!api.readCached<SupportPhone[]>('/admin/support/phones')) {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const res = await api.request<SupportPhone[]>('/admin/support/phones', {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setPhones(res.data);
    } catch (error) {
      if (controller.signal.aborted) return;
      setLoadError(error);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPhones();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadPhones]);

  useEffect(() => {
    if (!loadError) return;
    const retry = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      void loadPhones();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [loadError, loadPhones]);

  const counts = useMemo(
    () => ({
      all: phones.length,
      whatsapp: phones.filter((item) => item.has_whatsapp).length,
    }),
    [phones],
  );

  const copyNumber = async (item: SupportPhone) => {
    try {
      await navigator.clipboard.writeText(item.phone_number);
      setCopiedId(item.phone_id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === item.phone_id ? '' : current));
      }, 2000);
    } catch {
      setNotice(`انسخ الرقم يدويًا: ${item.phone_number}`);
    }
  };

  const openCreate = () => {
    setLabel('');
    setPhoneNumber('');
    setHasWhatsapp(false);
    setFormError(null);
    setFormModal({ mode: 'create' });
  };

  const openEdit = (item: SupportPhone) => {
    setLabel(item.label);
    setPhoneNumber(item.phone_number);
    setHasWhatsapp(item.has_whatsapp);
    setFormError(null);
    setFormModal({ mode: 'edit', phone: item });
  };

  const submitForm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!formModal || busy) return;
    setBusy(true);
    setFormError(null);
    setActionError(null);
    try {
      const payload = {
        label: label.trim(),
        phone_number: phoneNumber.trim(),
        has_whatsapp: hasWhatsapp,
        is_active: true,
      };
      if (formModal.mode === 'create') {
        const res = await api.request<SupportPhone>('/admin/support/phones', {
          method: 'POST',
          body: payload,
        });
        setNotice(
          `تمت إضافة «${res.data.label}» بنجاح — تظهر الأرقام المضافة بشكل فوري في التطبيق للعملاء.`,
        );
      } else {
        const res = await api.request<SupportPhone>(
          `/admin/support/phones/${formModal.phone.phone_id}`,
          {
            method: 'PATCH',
            body: payload,
          },
        );
        setNotice(
          `تم تحديث «${res.data.label}» بنجاح — تظهر التعديلات بشكل فوري في التطبيق للعملاء.`,
        );
      }
      setFormModal(null);
      await loadPhones();
    } catch (error) {
      setFormError(error);
    } finally {
      setBusy(false);
    }
  };

  const movePhone = async (item: SupportPhone, direction: -1 | 1) => {
    if (busy) return;
    const targetOrder = item.display_order + direction;
    if (targetOrder < 1 || targetOrder > phones.length) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.request<SupportPhone>(
        `/admin/support/phones/${item.phone_id}`,
        {
          method: 'PATCH',
          body: { display_order: targetOrder },
        },
      );
      setNotice(
        'تم تحديث ترتيب أرقام خدمة العملاء ويظهر الترتيب الجديد فورًا في التطبيق.',
      );
      await loadPhones();
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.request(`/admin/support/phones/${deleteTarget.phone_id}`, {
        method: 'DELETE',
      });
      setNotice(
        `تم حذف «${deleteTarget.label}» ولن يظهر بعد ذلك للعملاء في التطبيق.`,
      );
      setDeleteTarget(null);
      await loadPhones();
    } catch (error) {
      setActionError(error);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const formFieldErrors = formError instanceof ApiError ? formError.fields : {};
  const whatsappFieldError = formFieldErrors?.has_whatsapp?.[0];

  return (
    <div className="support-page">
      <PageTitle
        title="أرقام خدمة العملاء"
        description="إدارة أرقام التواصل والدعم الفني الظاهرة للعملاء داخل تطبيق الموبايل."
        action={
          <button
            type="button"
            className="support-btn primary"
            onClick={openCreate}
          >
            <Plus size={16} aria-hidden="true" />
            إضافة رقم جديد
          </button>
        }
      />

      <Notice>
        {notice || 'تظهر الأرقام المضافة بشكل فوري في التطبيق للعملاء.'}
      </Notice>
      {actionError ? <Failure error={actionError} /> : null}

      <section
        className="support-summary-grid"
        aria-label="ملخص أرقام خدمة العملاء"
      >
        <div className="support-stat-card">
          <div className="support-stat-info">
            <span className="support-stat-label">إجمالي الأرقام</span>
            <span className="support-stat-value">{counts.all}</span>
          </div>
          <span className="support-stat-icon" aria-hidden="true">
            <Headphones size={20} />
          </span>
        </div>
        <div className="support-stat-card">
          <div className="support-stat-info">
            <span className="support-stat-label">تدعم واتساب</span>
            <span className="support-stat-value">{counts.whatsapp}</span>
          </div>
          <span className="support-stat-icon" aria-hidden="true">
            <MessageCircle size={20} />
          </span>
        </div>
      </section>

      {loading && !phones.length ? (
        <Loading />
      ) : loadError ? (
        <Failure error={loadError} retry={() => void loadPhones()} />
      ) : !phones.length ? (
        <div className="support-empty">
          <Headphones size={30} aria-hidden="true" />
          <h3>لم تُضَف أرقام خدمة عملاء بعد</h3>
          <p>
            أضف أول رقم دعم هاتفي أو واتساب ليظهر تلقائيًا في تطبيق الموبايل تحت
            قسم التواصل مع خدمة العملاء.
          </p>
          <button
            type="button"
            className="support-btn primary"
            onClick={openCreate}
          >
            <Plus size={16} aria-hidden="true" />
            إضافة أول رقم
          </button>
        </div>
      ) : (
        <div className="support-list">
          {phones.map((item, index) => {
            const isCopied = copiedId === item.phone_id;
            return (
              <article className="support-phone-card" key={item.phone_id}>
                <div className="support-phone-top">
                  <div className="support-phone-main">
                    <span className="support-order-badge">
                      {item.display_order}
                    </span>
                    <div className="support-phone-info">
                      <div className="support-phone-title-row">
                        <h3 className="support-phone-label">{item.label}</h3>
                        {item.has_whatsapp && (
                          <span className="support-pill whatsapp">
                            <MessageCircle size={12} aria-hidden="true" />
                            يدعم واتساب
                          </span>
                        )}
                      </div>

                      <div className="support-number-row">
                        <span className="support-number-value">
                          {item.phone_number}
                        </span>
                        <button
                          type="button"
                          className="support-icon-btn"
                          title={isCopied ? 'تم النسخ' : 'نسخ الرقم'}
                          aria-label={`نسخ رقم ${item.label}`}
                          onClick={() => void copyNumber(item)}
                        >
                          {isCopied ? (
                            <Check size={14} aria-hidden="true" />
                          ) : (
                            <Copy size={14} aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="support-card-actions">
                    <button
                      type="button"
                      className="support-icon-btn"
                      aria-label={`تحريك ${item.label} لأعلى`}
                      title="تحريك لأعلى"
                      disabled={busy || index <= 0}
                      onClick={() => void movePhone(item, -1)}
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="support-icon-btn"
                      aria-label={`تحريك ${item.label} لأسفل`}
                      title="تحريك لأسفل"
                      disabled={busy || index >= phones.length - 1}
                      onClick={() => void movePhone(item, 1)}
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="support-btn"
                      disabled={busy}
                      onClick={() => openEdit(item)}
                    >
                      <Edit3 size={14} aria-hidden="true" />
                      تعديل
                    </button>
                    <button
                      type="button"
                      className="support-icon-btn danger"
                      aria-label={`حذف ${item.label}`}
                      title="حذف الرقم"
                      disabled={busy}
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Support Phone Modal */}
      <SupportModal
        open={formModal !== null}
        busy={busy}
        title={
          formModal?.mode === 'edit'
            ? 'تعديل رقم خدمة العملاء'
            : 'إضافة رقم خدمة عملاء جديد'
        }
        onClose={() => setFormModal(null)}
      >
        <form
          className="support-modal-form"
          onSubmit={(e) => void submitForm(e)}
        >
          {formError ? <Failure error={formError} /> : null}
          <Field
            label="اسم الرقم / القسم"
            name="label"
            errors={formFieldErrors}
          >
            <input
              type="text"
              required
              minLength={2}
              maxLength={100}
              placeholder="مثال: خدمة العملاء الرئيسية"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Field
            label="رقم الهاتف"
            name="phone_number"
            errors={formFieldErrors}
          >
            <input
              type="text"
              dir="ltr"
              required
              maxLength={32}
              placeholder="مثال: 01001234567 أو 19123"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
            />
          </Field>
          <p className="support-hint">
            أدخل الرقم مباشرة بدون الحاجة لعلامة <code>+</code> (مثل{' '}
            <code>01001234567</code> أو <code>19123</code>)، ويمكن استخدام رمز
            الدولة بـ <code>+</code> عند الحاجة.
          </p>
          <div className="support-checkbox-group">
            <label className="support-checkbox-row">
              <input
                type="checkbox"
                checked={hasWhatsapp}
                onChange={(e) => setHasWhatsapp(e.target.checked)}
              />
              يدعم التواصل عبر واتساب
            </label>
            {whatsappFieldError && (
              <p className="support-field-error" role="alert">
                {translateFieldReason('has_whatsapp', whatsappFieldError)}
              </p>
            )}
          </div>
          <div className="support-modal-footer">
            <button
              type="button"
              className="support-btn"
              disabled={busy}
              onClick={() => setFormModal(null)}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="support-btn primary"
              disabled={busy}
            >
              {busy
                ? 'جارٍ الحفظ…'
                : formModal?.mode === 'edit'
                  ? 'حفظ التعديلات'
                  : 'إضافة الرقم'}
            </button>
          </div>
        </form>
      </SupportModal>

      {/* Delete Confirmation Modal */}
      <SupportModal
        open={deleteTarget !== null}
        busy={busy}
        title="تأكيد حذف رقم خدمة العملاء"
        onClose={() => setDeleteTarget(null)}
      >
        <p style={{ margin: 0, color: 'var(--p-muted)' }}>
          {deleteTarget
            ? `هل تريد حذف «${deleteTarget.label}» (${deleteTarget.phone_number}) نهائيًا؟ لن يظهر بعد ذلك للعملاء.`
            : ''}
        </p>
        <div className="support-modal-footer">
          <button
            type="button"
            className="support-btn"
            disabled={busy}
            onClick={() => setDeleteTarget(null)}
          >
            تراجع
          </button>
          <button
            type="button"
            className="support-btn danger"
            disabled={busy}
            onClick={() => void confirmDelete()}
          >
            {busy ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
          </button>
        </div>
      </SupportModal>
    </div>
  );
}
