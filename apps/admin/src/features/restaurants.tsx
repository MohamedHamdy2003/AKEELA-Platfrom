import { Suspense, useEffect, useRef, useState } from 'react';
import { lazyWithRetry } from '@akeela/portal/chunk-recovery';
import {
  Check,
  CheckCircle2,
  AlertTriangle,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { query } from '@akeela/portal/api';
import {
  CustomSelect,
  type CustomSelectOption,
} from '@akeela/portal/custom-select';
import type {
  RestaurantPortalCredentials,
  RestaurantReview,
} from '@akeela/portal/models';
import {
  ActivityBadge,
  Failure,
  Field,
  Loading,
  Pager,
  PageTitle,
  ResourceState,
  TableSkeleton,
  useResource,
} from '@akeela/portal/ui';
import { api } from '../lib/api';
import { DetailWorkspace } from '../components/detail-workspace';
import { EmailVerification } from '../components/email-verification';
import './restaurants.css';

const loadRestaurantWorkspace = () =>
  import('./restaurant-workspace').then((m) => ({
    default: m.RestaurantWorkspace,
  }));
const RestaurantWorkspace = lazyWithRetry(loadRestaurantWorkspace);

export function Restaurants({
  revision = 0,
  analyticsRevision = revision,
  initialStatus,
  onInitialStatusConsumed,
}: {
  revision?: number;
  analyticsRevision?: number;
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
} = {}) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState(initialStatus ?? ''),
    [searchInput, setSearchInput] = useState(''),
    [debouncedSearch, setDebouncedSearch] = useState(''),
    [selected, setSelected] = useState<string | null>(null),
    [workspaceRest, setWorkspaceRest] = useState<RestaurantReview | null>(null),
    [confirmAction, setConfirmAction] = useState<'Active' | 'Suspended' | null>(
      null,
    ),
    [actionBusy, setActionBusy] = useState(false),
    [actionError, setActionError] = useState<unknown>(null),
    [revealedPasswords, setRevealedPasswords] = useState<
      Record<string, string | null>
    >({}),
    [loadingPasswordIds, setLoadingPasswordIds] = useState<
      Record<string, boolean>
    >({}),
    [copiedKey, setCopiedKey] = useState<string | null>(null),
    [credentialError, setCredentialError] = useState<unknown>(null);

  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 2000);
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flashCopied(key);
    } catch {
      setCredentialError(new Error('تعذّر النسخ إلى الحافظة.'));
    }
  };

  const fetchPortalPassword = async (
    restId: string,
  ): Promise<string | null> => {
    setLoadingPasswordIds((current) => ({ ...current, [restId]: true }));
    setCredentialError(null);
    try {
      const response = await api.request<RestaurantPortalCredentials>(
        `/admin/restaurants/${restId}/password`,
        { noCache: true },
      );
      return response.data.password ?? null;
    } catch (cause) {
      setCredentialError(cause);
      return null;
    } finally {
      setLoadingPasswordIds((current) => {
        const next = { ...current };
        delete next[restId];
        return next;
      });
    }
  };

  const togglePasswordVisibility = async (restId: string) => {
    if (Object.prototype.hasOwnProperty.call(revealedPasswords, restId)) {
      setRevealedPasswords((current) => {
        const next = { ...current };
        delete next[restId];
        return next;
      });
      return;
    }
    const password = await fetchPortalPassword(restId);
    if (password !== null) {
      setRevealedPasswords((current) => ({ ...current, [restId]: password }));
    }
  };

  const copyPassword = async (restId: string) => {
    const password = await fetchPortalPassword(restId);
    if (password !== null) {
      if (Object.prototype.hasOwnProperty.call(revealedPasswords, restId)) {
        setRevealedPasswords((current) => ({ ...current, [restId]: password }));
      }
      await copyText(`pass:${restId}`, password);
    }
  };

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
      setSelected(null);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  useEffect(() => {
    if (initialStatus !== undefined && initialStatus !== '') {
      setFilter(initialStatus);
      setPage(1);
      setSelected(null);
      setWorkspaceRest(null);
      onInitialStatusConsumed?.();
    }
  }, [initialStatus, onInitialStatusConsumed]);

  const resource = useResource<RestaurantReview[]>(
    api,
    '/admin/restaurants' +
      query({
        page,
        per_page: 10,
        activation_status: filter,
        search: debouncedSearch,
      }),
  );

  useEffect(() => {
    const last = resource.result?.meta?.last_page;
    if (last && page > last) setPage(Math.max(1, last));
  }, [resource.result?.meta?.last_page, page]);

  const item = resource.result?.data.find(
    (row) => row.profile.rest_id === selected,
  );
  const activeWorkspaceRest = workspaceRest
    ? (resource.result?.data.find(
        (row) => row.profile.rest_id === workspaceRest.profile.rest_id,
      ) ?? workspaceRest)
    : null;
  const confirmTarget = activeWorkspaceRest ?? item ?? null;

  useEffect(() => {
    if (selected && resource.result && !item) {
      setSelected(null);
    }
  }, [selected, resource.result, item]);

  const labels = {
    Pending: 'بانتظار التفعيل',
    Active: 'مفعّل',
    Suspended: 'معلّق',
  };

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (confirmAction) {
      setActionError(null);
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    } else {
      if (dialog && dialog.open) {
        dialog.close();
      }
    }
  }, [confirmAction]);

  const executeStatusChange = async () => {
    if (!confirmAction || !confirmTarget) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await api.request(
        '/admin/restaurants/' + confirmTarget.profile.rest_id + '/activation',
        {
          method: 'PATCH',
          body: { activation_status: confirmAction },
        },
      );
      if (
        workspaceRest &&
        workspaceRest.profile.rest_id === confirmTarget.profile.rest_id
      ) {
        setWorkspaceRest({
          ...confirmTarget,
          profile: {
            ...confirmTarget.profile,
            activation_status: confirmAction,
          },
        });
      }
      setConfirmAction(null);
      resource.reload();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      {activeWorkspaceRest ? (
        <Suspense fallback={<Loading />}>
          <RestaurantWorkspace
            restaurant={activeWorkspaceRest}
            revision={revision}
            analyticsRevision={analyticsRevision}
            onBack={() => setWorkspaceRest(null)}
            onRequestActivation={(action) => setConfirmAction(action)}
          />
        </Suspense>
      ) : (
        <DetailWorkspace
          selectedKey={item ? selected : null}
          title="مراجعة المطعم"
          onClose={() => setSelected(null)}
          details={
            item && (
              <>
                <div className="restaurant-detail-title-wrap">
                  <h2>{item.profile.rest_title}</h2>
                  <span
                    className={`status-pill activation-${item.profile.activation_status.toLowerCase()}`}
                  >
                    <i className="status-dot" aria-hidden="true" />
                    {labels[item.profile.activation_status]}
                  </span>
                </div>
                <div className="form-grid">
                  <div>
                    <h3>بيانات المطعم</h3>
                    <p>{item.profile.rest_description}</p>
                    <p>{item.profile.rest_address}</p>
                    <p>
                      <bdi>
                        {item.profile.latitude}, {item.profile.longitude}
                      </bdi>
                    </p>
                    <p>
                      <bdi>
                        {item.profile.opens_at} – {item.profile.closes_at}
                      </bdi>{' '}
                      · بتوقيت مصر
                    </p>
                    {item.profile.rest_image_url_mobile && (
                      <img
                        className="restaurant-thumbnail"
                        src={item.profile.rest_image_url_mobile}
                        alt={item.profile.rest_title}
                        loading="lazy"
                        decoding="async"
                      />
                    )}
                  </div>
                  <div>
                    <h3>بيانات المالك</h3>
                    <p>{item.owner?.full_name}</p>
                    <p className="email-cell">
                      <bdi>{item.owner?.email}</bdi>
                      {item.owner && (
                        <EmailVerification
                          verified={!!item.owner.email_verified_at}
                        />
                      )}
                      {item.owner?.email && (
                        <button
                          type="button"
                          className={`cred-icon-btn${copiedKey === `email:${item.profile.rest_id}` ? ' is-copied' : ''}`}
                          aria-label={`نسخ بريد ${item.profile.rest_title}`}
                          title={
                            copiedKey === `email:${item.profile.rest_id}`
                              ? 'تم نسخ البريد'
                              : 'نسخ البريد الإلكتروني'
                          }
                          onClick={() =>
                            void copyText(
                              `email:${item.profile.rest_id}`,
                              item.owner!.email,
                            )
                          }
                        >
                          {copiedKey === `email:${item.profile.rest_id}` ? (
                            <Check size={14} aria-hidden="true" />
                          ) : (
                            <Copy size={14} aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </p>
                    {item.has_saved_password !== false && (
                      <div className="cred-detail-password">
                        <span className="cred-detail-label">كلمة المرور</span>
                        <div className="cred-password-cell">
                          <span className="cred-password-pill">
                            {Object.prototype.hasOwnProperty.call(
                              revealedPasswords,
                              item.profile.rest_id,
                            ) ? (
                              <bdi className="cred-secret">
                                {revealedPasswords[item.profile.rest_id]}
                              </bdi>
                            ) : (
                              <span
                                className="cred-dots"
                                aria-label="كلمة المرور مخفية"
                              >
                                ••••••••
                              </span>
                            )}
                          </span>
                          <div className="cred-actions">
                            <button
                              type="button"
                              className={`cred-icon-btn${Object.prototype.hasOwnProperty.call(revealedPasswords, item.profile.rest_id) ? ' is-revealed' : ''}`}
                              aria-label={
                                Object.prototype.hasOwnProperty.call(
                                  revealedPasswords,
                                  item.profile.rest_id,
                                )
                                  ? `إخفاء كلمة مرور ${item.profile.rest_title}`
                                  : `إظهار كلمة مرور ${item.profile.rest_title}`
                              }
                              aria-pressed={Object.prototype.hasOwnProperty.call(
                                revealedPasswords,
                                item.profile.rest_id,
                              )}
                              title={
                                Object.prototype.hasOwnProperty.call(
                                  revealedPasswords,
                                  item.profile.rest_id,
                                )
                                  ? 'إخفاء كلمة المرور'
                                  : 'إظهار كلمة المرور'
                              }
                              disabled={
                                !!loadingPasswordIds[item.profile.rest_id]
                              }
                              onClick={() =>
                                void togglePasswordVisibility(
                                  item.profile.rest_id,
                                )
                              }
                            >
                              {loadingPasswordIds[item.profile.rest_id] ? (
                                <Loader2
                                  size={14}
                                  className="cred-spin"
                                  aria-hidden="true"
                                />
                              ) : Object.prototype.hasOwnProperty.call(
                                  revealedPasswords,
                                  item.profile.rest_id,
                                ) ? (
                                <EyeOff size={14} aria-hidden="true" />
                              ) : (
                                <Eye size={14} aria-hidden="true" />
                              )}
                            </button>
                            <button
                              type="button"
                              className={`cred-icon-btn${copiedKey === `pass:${item.profile.rest_id}` ? ' is-copied' : ''}`}
                              aria-label={`نسخ كلمة مرور ${item.profile.rest_title}`}
                              title={
                                copiedKey === `pass:${item.profile.rest_id}`
                                  ? 'تم نسخ كلمة المرور'
                                  : 'نسخ كلمة المرور'
                              }
                              disabled={
                                !!loadingPasswordIds[item.profile.rest_id]
                              }
                              onClick={() =>
                                void copyPassword(item.profile.rest_id)
                              }
                            >
                              {copiedKey === `pass:${item.profile.rest_id}` ? (
                                <Check size={14} aria-hidden="true" />
                              ) : (
                                <Copy size={14} aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                    <p>
                      <bdi>{item.owner?.phone}</bdi>
                    </p>
                    <div className="account-meta">
                      <span>
                        الحساب{' '}
                        <ActivityBadge active={!!item.owner?.is_active} />
                      </span>
                    </div>
                  </div>
                </div>
                <div className="actions restaurant-detail-actions">
                  <button
                    type="button"
                    className="button primary restaurant-goto-btn"
                    onMouseEnter={() => void loadRestaurantWorkspace()}
                    onFocus={() => void loadRestaurantWorkspace()}
                    onClick={() => {
                      setWorkspaceRest(item);
                      setSelected(null);
                    }}
                  >
                    <ExternalLink size={16} aria-hidden="true" />
                    الانتقال إلى المطعم
                  </button>
                  {item.profile.activation_status !== 'Active' && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => setConfirmAction('Active')}
                    >
                      تفعيل المطعم
                    </button>
                  )}
                  {item.profile.activation_status !== 'Suspended' && (
                    <button
                      type="button"
                      className="button danger"
                      onClick={() => setConfirmAction('Suspended')}
                    >
                      تعليق المطعم
                    </button>
                  )}
                </div>
              </>
            )
          }
        >
          <PageTitle
            title="المطاعم"
            description="راجع بيانات المطعم ثم فعّل حسابه أو علّقه، أو انتقل إلى ملفه لمتابعة طلباته ومكاسبه."
          />
          <div className="filters restaurants-filters">
            <Field label="بحث باسم المطعم أو المالك">
              <div className="restaurant-search-wrap">
                <Search
                  size={16}
                  className="restaurant-search-ico"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  className="restaurant-search-input"
                  value={searchInput}
                  placeholder="ابحث باسم المطعم أو اسم المالك..."
                  aria-label="بحث باسم المطعم أو اسم المالك"
                  onChange={(event) => setSearchInput(event.target.value)}
                />
                {searchInput && (
                  <button
                    type="button"
                    className="restaurant-search-clear"
                    aria-label="مسح البحث"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedSearch('');
                      setPage(1);
                      setSelected(null);
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </Field>
            <CustomSelect
              label="حالة التفعيل"
              size="sm"
              value={filter}
              options={[
                { value: '', label: 'جميع المطاعم' },
                ...Object.entries(labels).map(
                  ([key, label]): CustomSelectOption => ({
                    value: key,
                    label,
                    dotColor:
                      key === 'Active'
                        ? '#008657'
                        : key === 'Pending'
                          ? '#d97706'
                          : '#c3343f',
                  }),
                ),
              ]}
              onChange={(next) => {
                setFilter(next);
                setPage(1);
                setSelected(null);
              }}
            />
            {(filter || searchInput) && (
              <button
                type="button"
                className="button filters-reset"
                onClick={() => {
                  setFilter('');
                  setSearchInput('');
                  setDebouncedSearch('');
                  setPage(1);
                  setSelected(null);
                }}
              >
                إعادة ضبط
              </button>
            )}
          </div>
          {credentialError ? <Failure error={credentialError} /> : null}
          <ResourceState
            resource={resource}
            empty={!!resource.result && !resource.result.data.length}
            skeleton={<TableSkeleton columns={8} />}
          >
            <section className="panel">
              <div className="table-scroll">
                <table className="restaurants-table">
                  <thead>
                    <tr>
                      <th>الرقم</th>
                      <th>المطعم</th>
                      <th>المالك</th>
                      <th>البريد الإلكتروني</th>
                      <th>كلمة المرور</th>
                      <th>حالة التفعيل</th>
                      <th>استقبال الطلبات</th>
                      <th>المراجعة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resource.result?.data.map((row) => {
                      const restId = row.profile.rest_id;
                      const isRevealed = Object.prototype.hasOwnProperty.call(
                        revealedPasswords,
                        restId,
                      );
                      const isPassLoading = !!loadingPasswordIds[restId];
                      const isEmailCopied = copiedKey === `email:${restId}`;
                      const isPassCopied = copiedKey === `pass:${restId}`;
                      return (
                        <tr key={restId} data-selected={selected === restId}>
                          <td>
                            <bdi>#{restId}</bdi>
                          </td>
                          <td>
                            <strong>{row.profile.rest_title}</strong>
                          </td>
                          <td>{row.owner?.full_name ?? 'غير متاح'}</td>
                          <td>
                            {row.owner?.email ? (
                              <div className="cred-email-cell">
                                <bdi className="cred-email-text">
                                  {row.owner.email}
                                </bdi>
                                <EmailVerification
                                  verified={!!row.owner.email_verified_at}
                                />
                                <button
                                  type="button"
                                  className={`cred-icon-btn${isEmailCopied ? ' is-copied' : ''}`}
                                  aria-label={`نسخ بريد ${row.profile.rest_title}`}
                                  title={
                                    isEmailCopied
                                      ? 'تم نسخ البريد'
                                      : 'نسخ البريد الإلكتروني'
                                  }
                                  onClick={() =>
                                    void copyText(
                                      `email:${restId}`,
                                      row.owner!.email,
                                    )
                                  }
                                >
                                  {isEmailCopied ? (
                                    <Check size={14} aria-hidden="true" />
                                  ) : (
                                    <Copy size={14} aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="cred-unavailable">غير متاح</span>
                            )}
                          </td>
                          <td>
                            {row.has_saved_password === false ? (
                              <span className="cred-unavailable">
                                غير محفوظة
                              </span>
                            ) : (
                              <div className="cred-password-cell">
                                <span
                                  className={`cred-password-pill${isRevealed ? ' is-revealed' : ''}`}
                                >
                                  {isRevealed ? (
                                    <bdi className="cred-secret">
                                      {revealedPasswords[restId]}
                                    </bdi>
                                  ) : (
                                    <span
                                      className="cred-dots"
                                      aria-label="كلمة المرور مخفية"
                                    >
                                      ••••••••
                                    </span>
                                  )}
                                </span>
                                <div className="cred-actions">
                                  <button
                                    type="button"
                                    className={`cred-icon-btn${isRevealed ? ' is-revealed' : ''}`}
                                    aria-label={
                                      isRevealed
                                        ? `إخفاء كلمة مرور ${row.profile.rest_title}`
                                        : `إظهار كلمة مرور ${row.profile.rest_title}`
                                    }
                                    aria-pressed={isRevealed}
                                    title={
                                      isRevealed
                                        ? 'إخفاء كلمة المرور'
                                        : 'إظهار كلمة المرور'
                                    }
                                    disabled={isPassLoading}
                                    onClick={() =>
                                      void togglePasswordVisibility(restId)
                                    }
                                  >
                                    {isPassLoading ? (
                                      <Loader2
                                        size={14}
                                        className="cred-spin"
                                        aria-hidden="true"
                                      />
                                    ) : isRevealed ? (
                                      <EyeOff size={14} aria-hidden="true" />
                                    ) : (
                                      <Eye size={14} aria-hidden="true" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    className={`cred-icon-btn${isPassCopied ? ' is-copied' : ''}`}
                                    aria-label={`نسخ كلمة مرور ${row.profile.rest_title}`}
                                    title={
                                      isPassCopied
                                        ? 'تم نسخ كلمة المرور'
                                        : 'نسخ كلمة المرور'
                                    }
                                    disabled={isPassLoading}
                                    onClick={() => void copyPassword(restId)}
                                  >
                                    {isPassCopied ? (
                                      <Check size={14} aria-hidden="true" />
                                    ) : (
                                      <Copy size={14} aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>
                          <td>
                            <span
                              className={`status-pill activation-${row.profile.activation_status.toLowerCase()}`}
                            >
                              <i className="status-dot" aria-hidden="true" />
                              {labels[row.profile.activation_status]}
                            </span>
                          </td>
                          <td>
                            <ActivityBadge
                              active={row.profile.is_active}
                              activeLabel="مفتوح"
                              inactiveLabel="متوقف"
                            />
                          </td>
                          <td>
                            <button
                              className="button compact"
                              aria-expanded={selected === restId}
                              data-detail-record={restId}
                              onClick={() => setSelected(restId)}
                            >
                              مراجعة المطعم
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pager
                meta={resource.result?.meta}
                change={(nextPage) => {
                  setSelected(null);
                  setPage(nextPage);
                }}
              />
            </section>
          </ResourceState>
        </DetailWorkspace>
      )}

      {/* Confirmation Dialog for Restaurant Activation / Suspension */}
      <dialog
        ref={confirmDialogRef}
        className="restaurant-confirm-dialog"
        onCancel={(event) => {
          if (actionBusy) event.preventDefault();
        }}
        onClose={() => {
          if (!actionBusy) setConfirmAction(null);
        }}
        aria-labelledby="confirm-dialog-title"
      >
        {confirmAction && confirmTarget && (
          <div className="confirm-dialog-content">
            <div className="dialog-head">
              <div className="dialog-title-group">
                <span
                  className={`dialog-badge ${confirmAction === 'Active' ? 'badge-activate' : 'badge-suspend'}`}
                >
                  {confirmAction === 'Active' ? (
                    <CheckCircle2 size={20} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={20} aria-hidden="true" />
                  )}
                </span>
                <h2 id="confirm-dialog-title">
                  {confirmAction === 'Active'
                    ? 'تأكيد تفعيل المطعم'
                    : 'تأكيد تعليق المطعم'}
                </h2>
              </div>
              <button
                type="button"
                className="dialog-close-btn"
                aria-label="إغلاق"
                disabled={actionBusy}
                onClick={() => setConfirmAction(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="confirm-body">
              <div className="confirm-target-summary">
                <div className="confirm-target-row">
                  <span className="label">اسم المطعم:</span>
                  <span className="value">
                    {confirmTarget.profile.rest_title}
                  </span>
                </div>
                <div className="confirm-target-row">
                  <span className="label">رقم المطعم:</span>
                  <span className="value">
                    <bdi>#{confirmTarget.profile.rest_id}</bdi>
                  </span>
                </div>
                <div className="confirm-target-row">
                  <span className="label">المالك:</span>
                  <span className="value">
                    {confirmTarget.owner?.full_name ?? 'غير متاح'}
                  </span>
                </div>
              </div>

              <div
                className={`confirm-explanation ${confirmAction === 'Active' ? 'explain-activate' : 'explain-suspend'}`}
              >
                <strong>
                  {confirmAction === 'Active'
                    ? 'ماذا يعني تفعيل المطعم؟'
                    : 'ماذا يعني تعليق المطعم؟'}
                </strong>
                <p>
                  {confirmAction === 'Active'
                    ? 'سيسمح التفعيل للمطعم بالظهور للعملاء في التطبيق واستقبال طلبات الزبائن، وإدارة الأصناف وقائمة الطعام، بشرط نشاط حسابه وتوثيق البريد.'
                    : 'سيتم تعليق المطعم وإيقاف استقباله للطلبات فوراً ومنع أي تعديلات على حسابه. ستظل قراءة البيانات وسجل الطلبات السابقة متاحة للمراجعة.'}
                </p>
              </div>

              {!!actionError && <Failure error={actionError} />}

              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className={
                    'button ' +
                    (confirmAction === 'Active' ? 'primary' : 'danger')
                  }
                  disabled={actionBusy}
                  onClick={() => void executeStatusChange()}
                >
                  {actionBusy ? 'جارٍ التنفيذ…' : 'تأكيد'}
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={actionBusy}
                  onClick={() => setConfirmAction(null)}
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
