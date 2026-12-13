import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Headphones,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError } from '@akeela/portal/api';
import type { SupportPhone } from '@akeela/portal/models';
import {
  Failure,
  Field,
  Loading,
  Notice,
  PageTitle,
  dateTime,
} from '@akeela/portal/ui';
import { api } from '../lib/api';
import './support-phones.css';

type StatusFilter = 'all' | 'active' | 'inactive';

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

  const [filter, setFilter] = useState<StatusFilter>('all');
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
  const [workingHours, setWorkingHours] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState<unknown>(null);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<SupportPhone | null>(null);

  const loadPhones = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.request<SupportPhone[]>('/admin/support/phones');
      setPhones(res.data);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPhones();
  }, [loadPhones]);

  const counts = useMemo(
    () => ({
      all: phones.length,
      active: phones.filter((item) => item.is_active).length,
      inactive: phones.filter((item) => !item.is_active).length,
      whatsapp: phones.filter((item) => item.is_active && item.has_whatsapp)
        .length,
    }),
    [phones],
  );

  const visiblePhones = useMemo(() => {
    if (filter === 'active') return phones.filter((item) => item.is_active);
    if (filter === 'inactive') return phones.filter((item) => !item.is_active);
    return phones;
  }, [phones, filter]);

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
    setWorkingHours('');
    setIsActive(true);
    setFormError(null);
    setFormModal({ mode: 'create' });
  };

  const openEdit = (item: SupportPhone) => {
    setLabel(item.label);
    setPhoneNumber(item.phone_number);
    setHasWhatsapp(item.has_whatsapp);
    setWorkingHours(item.working_hours ?? '');
    setIsActive(item.is_active);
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
      const trimmedHours = workingHours.trim();
      const payload = {
        label: label.trim(),
        phone_number: phoneNumber.trim(),
        has_whatsapp: hasWhatsapp,
        working_hours: trimmedHours ? trimmedHours : null,
        is_active: isActive,
      };
      if (formModal.mode === 'create') {
        const res = await api.request<SupportPhone>('/admin/support/phones', {
          method: 'POST',
          body: payload,
        });
        setNotice(`تمت إضافة رقم خدمة العملاء «${res.data.label}» بنجاح.`);
      } else {
        const res = await api.request<SupportPhone>(
          `/admin/support/phones/${formModal.phone.phone_id}`,
          {
            method: 'PATCH',
            body: payload,
          },
        );
        setNotice(`تم تحديث رقم «${res.data.label}» بنجاح.`);
      }
      setFormModal(null);
      await loadPhones();
    } catch (error) {
      setFormError(error);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (item: SupportPhone) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.request<SupportPhone>(
        `/admin/support/phones/${item.phone_id}`,
        {
          method: 'PATCH',
          body: { is_active: !item.is_active },
        },
      );
      setNotice(
        res.data.is_active
          ? `تم تفعيل وإظهار «${res.data.label}» للعملاء.`
          : `تم إخفاء «${res.data.label}» مؤقتًا عن العملاء.`,
      );
      await loadPhones();
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  };

  const movePhone = async (item: SupportPhone, direction: -1 | 1) => {
    if (busy || filter !== 'all') return;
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
      setNotice('تم تحديث ترتيب أرقام خدمة العملاء.');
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
      setNotice(`تم حذف رقم خدمة العملاء «${deleteTarget.label}».`);
      setDeleteTarget(null);
      await loadPhones();
    } catch (error) {
      setActionError(error);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const isInternationalInput = phoneNumber.trim().startsWith('+');
  const formFieldErrors = formError instanceof ApiError ? formError.fields : {};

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

      {notice && <Notice>{notice}</Notice>}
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
            <span className="support-stat-label">المفعّلة في التطبيق</span>
            <span className="support-stat-value">{counts.active}</span>
          </div>
          <span className="support-stat-icon" aria-hidden="true">
            <Phone size={20} />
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

      <div className="support-toolbar">
        <div
          className="support-filter-group"
          role="group"
          aria-label="تصفية أرقام خدمة العملاء"
        >
          {(
            [
              ['all', 'الكل', counts.all],
              ['active', 'المفعّلة', counts.active],
              ['inactive', 'المخفية', counts.inactive],
            ] as const
          ).map(([key, text, count]) => (
            <button
              key={key}
              type="button"
              className="support-filter-btn"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              <span>{text}</span>
              <span className="support-filter-count">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {loading && !phones.length ? (
        <Loading />
      ) : loadError ? (
        <Failure error={loadError} retry={() => void loadPhones()} />
      ) : !visiblePhones.length ? (
        <div className="support-empty">
          <Headphones size={30} aria-hidden="true" />
          <h3>
            {phones.length
              ? 'لا توجد أرقام ضمن هذا الفلتر'
              : 'لم تُضَف أرقام خدمة عملاء بعد'}
          </h3>
          <p>
            {phones.length
              ? 'جرّب اختيار «الكل» لعرض جميع أرقام خدمة العملاء المسجّلة.'
              : 'أضف أول رقم دعم هاتفي أو واتساب ليظهر تلقائيًا في تطبيق الموبايل تحت قسم التواصل مع خدمة العملاء.'}
          </p>
          {!phones.length && (
            <button
              type="button"
              className="support-btn primary"
              onClick={openCreate}
            >
              <Plus size={16} aria-hidden="true" />
              إضافة أول رقم
            </button>
          )}
        </div>
      ) : (
        <div className="support-list">
          {visiblePhones.map((item) => {
            const globalIndex = phones.findIndex(
              (p) => p.phone_id === item.phone_id,
            );
            const isCopied = copiedId === item.phone_id;
            return (
              <article
                className="support-phone-card"
                key={item.phone_id}
                data-active={item.is_active}
              >
                <div className="support-phone-top">
                  <div className="support-phone-main">
                    <span className="support-order-badge">
                      {item.display_order}
                    </span>
                    <div className="support-phone-info">
                      <div className="support-phone-title-row">
                        <h3 className="support-phone-label">{item.label}</h3>
                        <span
                          className={`support-pill ${item.is_active ? 'active' : 'inactive'}`}
                        >
                          {item.is_active ? 'مفعّل' : 'مخفي'}
                        </span>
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

                      <div className="support-meta-row">
                        {item.working_hours && (
                          <span className="support-meta-chip">
                            <Clock size={13} aria-hidden="true" />
                            {item.working_hours}
                          </span>
                        )}
                        <span>آخر تحديث: {dateTime(item.updated_at)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="support-card-actions">
                    <button
                      type="button"
                      className="support-icon-btn"
                      aria-label={`تحريك ${item.label} لأعلى`}
                      title={
                        filter !== 'all'
                          ? 'إعادة الترتيب متاحة عند عرض «الكل»'
                          : 'تحريك لأعلى'
                      }
                      disabled={busy || filter !== 'all' || globalIndex <= 0}
                      onClick={() => void movePhone(item, -1)}
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="support-icon-btn"
                      aria-label={`تحريك ${item.label} لأسفل`}
                      title={
                        filter !== 'all'
                          ? 'إعادة الترتيب متاحة عند عرض «الكل»'
                          : 'تحريك لأسفل'
                      }
                      disabled={
                        busy ||
                        filter !== 'all' ||
                        globalIndex === -1 ||
                        globalIndex >= phones.length - 1
                      }
                      onClick={() => void movePhone(item, 1)}
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="support-btn"
                      disabled={busy}
                      onClick={() => void toggleActive(item)}
                    >
                      {item.is_active ? (
                        <>
                          <EyeOff size={14} aria-hidden="true" />
                          إخفاء
                        </>
                      ) : (
                        <>
                          <Eye size={14} aria-hidden="true" />
                          تفعيل
                        </>
                      )}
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
              placeholder="+201001234567 أو 19123"
              value={phoneNumber}
              onChange={(e) => {
                const next = e.target.value;
                setPhoneNumber(next);
                if (!next.trim().startsWith('+') && hasWhatsapp) {
                  setHasWhatsapp(false);
                }
              }}
            />
          </Field>
          <p className="support-hint">
            يدعم الأرقام الدولية بصيغة <code>+2010…</code> أو الخطوط الساخنة من
            4 إلى 6 أرقام (مثل <code>19123</code>).
          </p>
          <Field
            label="ساعات العمل (اختياري)"
            name="working_hours"
            errors={formFieldErrors}
          >
            <input
              type="text"
              maxLength={120}
              placeholder="مثال: يوميًا من 9:00 صباحًا حتى 2:00 صباحًا"
              value={workingHours}
              onChange={(e) => setWorkingHours(e.target.value)}
            />
          </Field>
          <label className="support-checkbox-row">
            <input
              type="checkbox"
              checked={hasWhatsapp}
              disabled={!isInternationalInput}
              onChange={(e) => setHasWhatsapp(e.target.checked)}
            />
            يدعم التواصل عبر واتساب (يتطلب رقمًا دوليًا يبدأ بـ +)
          </label>
          <label className="support-checkbox-row">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            إظهار الرقم للعملاء في التطبيق فورًا
          </label>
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
