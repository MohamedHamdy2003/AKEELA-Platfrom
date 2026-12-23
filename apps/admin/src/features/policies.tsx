import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError } from '@akeela/portal/api';
import type {
  PolicyCategory,
  PolicyDetail,
  PolicySection,
  PolicySummary,
} from '@akeela/portal/models';
import { CustomSelect } from '@akeela/portal/custom-select';
import {
  Failure,
  Field,
  Loading,
  Notice,
  PageTitle,
  dateTime,
} from '@akeela/portal/ui';
import { api } from '../lib/api';
import './policies.css';

type CategoryFilter = 'all' | PolicyCategory;

function categoryLabel(category: PolicyCategory): string {
  return category === 'legal' ? 'مستند قانوني' : 'سياسة تشغيلية';
}

function FormattedClauseBody({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = String(content ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const out: Array<
      { kind: 'p'; text: string } | { kind: 'ul'; items: string[] }
    > = [];
    let bullets: string[] = [];
    const flush = () => {
      if (!bullets.length) return;
      out.push({ kind: 'ul', items: bullets });
      bullets = [];
    };
    for (const line of lines) {
      if (/^[-•*]\s+/.test(line)) {
        bullets.push(line.replace(/^[-•*]\s+/, '').trim());
      } else {
        flush();
        out.push({ kind: 'p', text: line });
      }
    }
    flush();
    return out;
  }, [content]);

  return (
    <div className="clause-card-body">
      {blocks.map((block, idx) =>
        block.kind === 'p' ? (
          <p key={idx}>{block.text}</p>
        ) : (
          <ul key={idx}>
            {block.items.map((item, itemIdx) => (
              <li key={itemIdx}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

function ModalDialog({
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
      className="policy-modal"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current && !busy) onClose();
      }}
    >
      <div className="policy-modal-inner">
        <div className="policy-modal-head">
          <h3>{title}</h3>
          <button
            type="button"
            className="icon-mini-btn"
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

export function Policies() {
  const initialCachedList = api.readCached<PolicySummary[]>('/admin/policies');
  const [policies, setPolicies] = useState<PolicySummary[]>(
    () => initialCachedList?.data ?? [],
  );
  const [listLoading, setListLoading] = useState(() => !initialCachedList);
  const [listError, setListError] = useState<unknown>(null);

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialCachedList?.data[0]?.policy_id ?? null,
  );
  const [detail, setDetail] = useState<PolicyDetail | null>(() => {
    const firstId = initialCachedList?.data[0]?.policy_id;
    return firstId
      ? (api.readCached<PolicyDetail>(`/admin/policies/${firstId}`)?.data ??
          null)
      : null;
  });
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<unknown>(null);

  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');

  // Create policy modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createSlug, setCreateSlug] = useState('');
  const [createCategory, setCreateCategory] =
    useState<PolicyCategory>('operational');
  const [createSummary, setCreateSummary] = useState('');
  const [createActive, setCreateActive] = useState(true);
  const [createFirstTitle, setCreateFirstTitle] = useState('');
  const [createFirstContent, setCreateFirstContent] = useState('');
  const [createError, setCreateError] = useState<unknown>(null);

  // Edit policy metadata modal state
  const [editPolicyOpen, setEditPolicyOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] =
    useState<PolicyCategory>('operational');
  const [editSummary, setEditSummary] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editPolicyError, setEditPolicyError] = useState<unknown>(null);

  // Add / Edit clause modal state
  const [clauseModal, setClauseModal] = useState<
    { mode: 'create' } | { mode: 'edit'; section: PolicySection } | null
  >(null);
  const [clauseTitle, setClauseTitle] = useState('');
  const [clauseContent, setClauseContent] = useState('');
  const [clauseError, setClauseError] = useState<unknown>(null);

  // Delete confirmation modal state
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: 'policy'; policy: PolicyDetail }
    | { kind: 'section'; policyId: string; section: PolicySection }
    | null
  >(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailReqId = useRef(0);
  const skipNextLoadIdRef = useRef<string | null>(null);

  const loadList = useCallback(async (preferredId?: string | null) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    if (!api.readCached<PolicySummary[]>('/admin/policies')) {
      setListLoading(true);
    }
    setListError(null);
    try {
      const response = await api.request<PolicySummary[]>('/admin/policies', {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const items = response.data;
      setPolicies(items);
      setSelectedId((prev) => {
        const candidate = preferredId !== undefined ? preferredId : prev;
        if (candidate && items.some((item) => item.policy_id === candidate)) {
          return candidate;
        }
        return items[0]?.policy_id ?? null;
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setListError(error);
    } finally {
      if (!controller.signal.aborted) {
        setListLoading(false);
      }
    }
  }, []);

  const loadDetail = useCallback(async (policyId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const reqId = ++detailReqId.current;
    const cached = api.readCached<PolicyDetail>(`/admin/policies/${policyId}`);
    if (cached) {
      setDetail(cached.data);
      setDetailLoading(false);
    } else {
      setDetailLoading(true);
    }
    setDetailError(null);
    try {
      const response = await api.request<PolicyDetail>(
        `/admin/policies/${policyId}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted || reqId !== detailReqId.current) return;
      setDetail(response.data);
    } catch (error) {
      if (controller.signal.aborted || reqId !== detailReqId.current) return;
      setDetailError(error);
    } finally {
      if (!controller.signal.aborted && reqId === detailReqId.current) {
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadList();
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [loadList]);

  useEffect(() => {
    if (!listError) return;
    const retry = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      void loadList();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [listError, loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    if (skipNextLoadIdRef.current === selectedId) {
      skipNextLoadIdRef.current = null;
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const filteredPolicies = useMemo(() => {
    if (categoryFilter === 'all') return policies;
    return policies.filter((item) => item.category === categoryFilter);
  }, [policies, categoryFilter]);

  useEffect(() => {
    if (!filteredPolicies.length) return;
    if (
      !selectedId ||
      !filteredPolicies.some((item) => item.policy_id === selectedId)
    ) {
      setSelectedId(filteredPolicies[0]!.policy_id);
    }
  }, [filteredPolicies, selectedId]);

  const activeDetail =
    detail && detail.policy_id === selectedId ? detail : null;
  const createFieldErrors =
    createError instanceof ApiError ? createError.fields : {};
  const editPolicyFieldErrors =
    editPolicyError instanceof ApiError ? editPolicyError.fields : {};
  const clauseFieldErrors =
    clauseError instanceof ApiError ? clauseError.fields : {};
  const hasFirstClauseDraft = Boolean(
    createFirstTitle.trim() || createFirstContent.trim(),
  );

  const counts = useMemo(
    () => ({
      all: policies.length,
      legal: policies.filter((item) => item.category === 'legal').length,
      operational: policies.filter((item) => item.category === 'operational')
        .length,
    }),
    [policies],
  );

  const storeLinks = useMemo(() => {
    const privacy = policies.find((p) => p.slug === 'privacy-policy');
    const terms = policies.find((p) => p.slug === 'terms-and-conditions');
    const origin = privacy?.public_url
      ? privacy.public_url.replace(/\/legal\/privacy-policy$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';
    return [
      {
        label: 'رابط سياسة الخصوصية (المتاجر)',
        url: privacy?.public_url ?? `${origin}/legal/privacy-policy`,
      },
      {
        label: 'رابط الشروط والأحكام',
        url: terms?.public_url ?? `${origin}/legal/terms-and-conditions`,
      },
      {
        label: 'رابط حذف الحساب (Google Play)',
        url: `${origin}/account-deletion`,
      },
    ];
  }, [policies]);

  const copyToClipboard = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => {
        setCopiedUrl((current) => (current === url ? '' : current));
      }, 2000);
    } catch {
      setNotice(`انسخ الرابط يدويًا: ${url}`);
    }
  };

  const openCreateDialog = () => {
    setCreateTitle('');
    setCreateSlug('');
    setCreateCategory('operational');
    setCreateSummary('');
    setCreateActive(true);
    setCreateFirstTitle('');
    setCreateFirstContent('');
    setCreateError(null);
    setCreateOpen(true);
  };

  const submitCreatePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setCreateError(null);
    setActionError(null);
    try {
      const payload: Record<string, unknown> = {
        slug: createSlug.trim().toLowerCase(),
        category: createCategory,
        title: createTitle.trim(),
        summary: createSummary.trim(),
        is_active: createActive,
      };
      if (createFirstTitle.trim() || createFirstContent.trim()) {
        payload.sections = [
          {
            title: createFirstTitle.trim(),
            content: createFirstContent.trim(),
          },
        ];
      }
      const res = await api.request<PolicyDetail>('/admin/policies', {
        method: 'POST',
        body: payload,
      });
      setCreateOpen(false);
      setNotice(`تم إنشاء السياسة «${res.data.title}» بنجاح.`);
      skipNextLoadIdRef.current = res.data.policy_id;
      setDetail(res.data);
      setSelectedId(res.data.policy_id);
      if (categoryFilter !== 'all' && res.data.category !== categoryFilter) {
        setCategoryFilter('all');
      }
      await loadList(res.data.policy_id);
    } catch (error) {
      setCreateError(error);
    } finally {
      setBusy(false);
    }
  };

  const openEditPolicyDialog = () => {
    if (!activeDetail) return;
    setEditTitle(activeDetail.title);
    setEditCategory(activeDetail.category);
    setEditSummary(activeDetail.summary);
    setEditActive(activeDetail.is_active);
    setEditPolicyError(null);
    setEditPolicyOpen(true);
  };

  const submitEditPolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeDetail || busy) return;
    setBusy(true);
    setEditPolicyError(null);
    setActionError(null);
    try {
      const payload: Record<string, unknown> = {
        title: editTitle.trim(),
        category: editCategory,
        summary: editSummary.trim(),
      };
      if (!activeDetail.is_system) {
        payload.is_active = editActive;
      }
      const res = await api.request<PolicyDetail>(
        `/admin/policies/${activeDetail.policy_id}`,
        {
          method: 'PATCH',
          body: payload,
        },
      );
      setDetail(res.data);
      setEditPolicyOpen(false);
      setNotice(
        `تم تحديث بيانات «${res.data.title}» (الإصدار ${res.data.version}).`,
      );
      await loadList(res.data.policy_id);
    } catch (error) {
      setEditPolicyError(error);
    } finally {
      setBusy(false);
    }
  };

  const togglePolicyActive = async () => {
    if (!activeDetail || activeDetail.is_system || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.request<PolicyDetail>(
        `/admin/policies/${activeDetail.policy_id}`,
        {
          method: 'PATCH',
          body: { is_active: !activeDetail.is_active },
        },
      );
      setDetail(res.data);
      setNotice(
        res.data.is_active
          ? `تم نشر السياسة «${res.data.title}» في التطبيق والويب.`
          : `تم تحويل «${res.data.title}» إلى مسودة مخفية.`,
      );
      await loadList(res.data.policy_id);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  };

  const movePolicy = async (policy: PolicySummary, direction: -1 | 1) => {
    if (busy || categoryFilter !== 'all') return;
    const targetOrder = policy.display_order + direction;
    if (targetOrder < 1 || targetOrder > policies.length) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.request<PolicyDetail>(
        `/admin/policies/${policy.policy_id}`,
        {
          method: 'PATCH',
          body: { display_order: targetOrder },
        },
      );
      if (detail?.policy_id === policy.policy_id) {
        setDetail(res.data);
      }
      setNotice('تم تحديث ترتيب السياسات.');
      await loadList(selectedId);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  };

  const openAddClause = () => {
    setClauseTitle('');
    setClauseContent('');
    setClauseError(null);
    setClauseModal({ mode: 'create' });
  };

  const openEditClause = (section: PolicySection) => {
    setClauseTitle(section.title);
    setClauseContent(section.content);
    setClauseError(null);
    setClauseModal({ mode: 'edit', section });
  };

  const submitClause = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeDetail || !clauseModal || busy) return;
    setBusy(true);
    setClauseError(null);
    setActionError(null);
    try {
      if (clauseModal.mode === 'create') {
        await api.request<PolicySection>(
          `/admin/policies/${activeDetail.policy_id}/sections`,
          {
            method: 'POST',
            body: {
              title: clauseTitle.trim(),
              content: clauseContent.trim(),
            },
          },
        );
        setNotice('تمت إضافة البند الجديد وتحديث إصدار السياسة.');
      } else {
        await api.request<PolicySection>(
          `/admin/policies/${activeDetail.policy_id}/sections/${clauseModal.section.section_id}`,
          {
            method: 'PATCH',
            body: {
              title: clauseTitle.trim(),
              content: clauseContent.trim(),
            },
          },
        );
        setNotice('تم حفظ تعديل البند وتحديث إصدار السياسة.');
      }
      setClauseModal(null);
      await Promise.all([
        loadDetail(activeDetail.policy_id),
        loadList(activeDetail.policy_id),
      ]);
    } catch (error) {
      setClauseError(error);
    } finally {
      setBusy(false);
    }
  };

  const moveClause = async (section: PolicySection, direction: -1 | 1) => {
    if (!activeDetail || busy) return;
    const targetOrder = section.display_order + direction;
    if (targetOrder < 1 || targetOrder > activeDetail.sections.length) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.request<PolicySection>(
        `/admin/policies/${activeDetail.policy_id}/sections/${section.section_id}`,
        {
          method: 'PATCH',
          body: { display_order: targetOrder },
        },
      );
      setNotice('تم تحديث ترتيب البنود.');
      await Promise.all([
        loadDetail(activeDetail.policy_id),
        loadList(activeDetail.policy_id),
      ]);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy(false);
    }
  };

  const executeDelete = async () => {
    if (!confirmDelete || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      if (confirmDelete.kind === 'policy') {
        await api.request(`/admin/policies/${confirmDelete.policy.policy_id}`, {
          method: 'DELETE',
        });
        setNotice(`تم حذف السياسة «${confirmDelete.policy.title}» نهائيًا.`);
        setConfirmDelete(null);
        setDetail(null);
        await loadList(null);
      } else {
        await api.request(
          `/admin/policies/${confirmDelete.policyId}/sections/${confirmDelete.section.section_id}`,
          { method: 'DELETE' },
        );
        setNotice(`تم حذف البند «${confirmDelete.section.title}».`);
        setConfirmDelete(null);
        await Promise.all([
          loadDetail(confirmDelete.policyId),
          loadList(confirmDelete.policyId),
        ]);
      }
    } catch (error) {
      setActionError(error);
      setConfirmDelete(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="policies-page">
      <PageTitle
        title="السياسات والقواعد"
        description="إدارة سياسة الخصوصية والشروط والأحكام وسياسات التوصيل والدفع والإلغاء المنشورة لتطبيق الموبايل ومتاجر التطبيقات."
        action={
          <button
            type="button"
            className="policy-action-btn primary"
            onClick={openCreateDialog}
          >
            <FilePlus2 size={16} aria-hidden="true" />
            إضافة سياسة جديدة
          </button>
        }
      />

      {notice && <Notice>{notice}</Notice>}
      {actionError ? <Failure error={actionError} /> : null}

      <section
        className="policies-store-strip"
        aria-label="روابط متاجر التطبيقات الرسمية"
      >
        <div className="policies-store-head">
          <span className="policies-store-title">
            <ShieldCheck size={18} aria-hidden="true" />
            روابط الامتثال الجاهزة لـ Google Play وApp Store
          </span>
          <span className="policies-store-hint">
            تتحدّث هذه الصفحات العامة تلقائيًا وفوريًا مع كل تعديل تحفظه هنا.
          </span>
        </div>
        <div className="policies-store-links">
          {storeLinks.map((item) => {
            const isCopied = copiedUrl === item.url;
            return (
              <div className="store-link-card" key={item.url}>
                <div className="store-link-info">
                  <span className="store-link-label">{item.label}</span>
                  <span className="store-link-url" title={item.url}>
                    {item.url}
                  </span>
                </div>
                <div className="store-link-actions">
                  <button
                    type="button"
                    className="icon-mini-btn"
                    title={isCopied ? 'تم النسخ' : 'نسخ الرابط'}
                    aria-label={`نسخ ${item.label}`}
                    onClick={() => void copyToClipboard(item.url)}
                  >
                    {isCopied ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                  </button>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="icon-mini-btn"
                    title="فتح الصفحة العامة"
                    aria-label={`فتح ${item.label}`}
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="policies-toolbar">
        <div
          className="policies-filter-group"
          role="group"
          aria-label="تصفية السياسات حسب التصنيف"
        >
          {(
            [
              ['all', 'الكل', counts.all],
              ['legal', 'المستندات القانونية', counts.legal],
              ['operational', 'السياسات التشغيلية', counts.operational],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              className="policies-filter-btn"
              aria-pressed={categoryFilter === key}
              onClick={() => setCategoryFilter(key)}
            >
              <span>{label}</span>
              <span className="policies-filter-count">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {listLoading && !policies.length ? (
        <Loading />
      ) : listError ? (
        <Failure error={listError} retry={() => void loadList()} />
      ) : !policies.length ? (
        <div className="policy-empty-card">
          <p>لا توجد سياسات مسجّلة حتى الآن.</p>
          <button
            type="button"
            className="policy-action-btn primary"
            onClick={openCreateDialog}
          >
            <FilePlus2 size={16} aria-hidden="true" />
            إضافة أول سياسة
          </button>
        </div>
      ) : (
        <div className="policies-workspace">
          <aside className="policies-list-column" aria-label="قائمة السياسات">
            {filteredPolicies.map((item) => {
              const globalIndex = policies.findIndex(
                (p) => p.policy_id === item.policy_id,
              );
              return (
                <div
                  key={item.policy_id}
                  className="policy-nav-card"
                  data-selected={selectedId === item.policy_id}
                >
                  <button
                    type="button"
                    className="policy-nav-select"
                    aria-current={
                      selectedId === item.policy_id ? 'true' : undefined
                    }
                    onClick={() => {
                      setNotice('');
                      setActionError(null);
                      setSelectedId(item.policy_id);
                    }}
                  >
                    <div className="policy-nav-badges">
                      <span className={`policy-pill ${item.category}`}>
                        {categoryLabel(item.category)}
                      </span>
                      <span
                        className={`policy-pill ${item.is_active ? 'published' : 'draft'}`}
                      >
                        {item.is_active ? 'منشورة' : 'مسودة'}
                      </span>
                      {item.is_system && (
                        <span className="policy-pill system">
                          مطلوبة للمتاجر
                        </span>
                      )}
                    </div>
                    <h3 className="policy-nav-title">{item.title}</h3>
                    <p className="policy-nav-summary">{item.summary}</p>
                  </button>
                  <div className="policy-nav-footer">
                    <span>
                      الإصدار {item.version} · {item.sections_count} بنود
                    </span>
                    <div className="policy-order-controls">
                      <button
                        type="button"
                        className="icon-mini-btn"
                        aria-label={`تحريك ${item.title} لأعلى`}
                        title={
                          categoryFilter !== 'all'
                            ? 'إعادة الترتيب متاحة عند عرض «الكل»'
                            : 'تحريك لأعلى'
                        }
                        disabled={
                          busy || categoryFilter !== 'all' || globalIndex <= 0
                        }
                        onClick={() => void movePolicy(item, -1)}
                      >
                        <ArrowUp size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-mini-btn"
                        aria-label={`تحريك ${item.title} لأسفل`}
                        title={
                          categoryFilter !== 'all'
                            ? 'إعادة الترتيب متاحة عند عرض «الكل»'
                            : 'تحريك لأسفل'
                        }
                        disabled={
                          busy ||
                          categoryFilter !== 'all' ||
                          globalIndex === -1 ||
                          globalIndex >= policies.length - 1
                        }
                        onClick={() => void movePolicy(item, 1)}
                      >
                        <ArrowDown size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </aside>

          <section
            className="policy-detail-column"
            aria-label="تفاصيل السياسة المحددة"
          >
            {detailLoading && !activeDetail ? (
              <Loading />
            ) : detailError ? (
              <Failure
                error={detailError}
                retry={() => selectedId && void loadDetail(selectedId)}
              />
            ) : activeDetail ? (
              <>
                <div className="policy-hero-card">
                  <div className="policy-hero-top">
                    <div className="policy-hero-heading">
                      <div className="policy-nav-badges">
                        <span
                          className={`policy-pill ${activeDetail.category}`}
                        >
                          {categoryLabel(activeDetail.category)}
                        </span>
                        <span
                          className={`policy-pill ${activeDetail.is_active ? 'published' : 'draft'}`}
                        >
                          {activeDetail.is_active ? 'منشورة' : 'مسودة مخفية'}
                        </span>
                        {activeDetail.is_system && (
                          <span className="policy-pill system">
                            مطلوبة للمتاجر
                          </span>
                        )}
                      </div>
                      <h2>{activeDetail.title}</h2>
                      <p className="policy-hero-summary">
                        {activeDetail.summary}
                      </p>
                      <div className="policy-hero-meta">
                        <span className="policy-slug-chip">
                          {activeDetail.slug}
                        </span>
                        <span>الإصدار {activeDetail.version}</span>
                        <span>·</span>
                        <span>{activeDetail.sections.length} بنود</span>
                        <span>·</span>
                        <span>
                          آخر تحديث: {dateTime(activeDetail.updated_at)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="policy-hero-actions">
                    <button
                      type="button"
                      className="policy-action-btn"
                      disabled={busy}
                      onClick={openEditPolicyDialog}
                    >
                      <Edit3 size={15} aria-hidden="true" />
                      تعديل بيانات السياسة
                    </button>
                    {!activeDetail.is_system && (
                      <button
                        type="button"
                        className="policy-action-btn"
                        disabled={busy}
                        onClick={() => void togglePolicyActive()}
                      >
                        {activeDetail.is_active ? (
                          <>
                            <EyeOff size={15} aria-hidden="true" />
                            تحويل لمسودة
                          </>
                        ) : (
                          <>
                            <Eye size={15} aria-hidden="true" />
                            نشر السياسة
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="policy-action-btn"
                      onClick={() =>
                        void copyToClipboard(activeDetail.public_url)
                      }
                    >
                      {copiedUrl === activeDetail.public_url ? (
                        <>
                          <Check size={15} aria-hidden="true" />
                          تم نسخ الرابط
                        </>
                      ) : (
                        <>
                          <Copy size={15} aria-hidden="true" />
                          نسخ الرابط العام
                        </>
                      )}
                    </button>
                    {activeDetail.is_active && (
                      <a
                        href={activeDetail.public_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="policy-action-btn"
                      >
                        <ExternalLink size={15} aria-hidden="true" />
                        معاينة الصفحة العامة
                      </a>
                    )}
                    {!activeDetail.is_system && (
                      <button
                        type="button"
                        className="policy-action-btn danger"
                        disabled={busy}
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'policy',
                            policy: activeDetail,
                          })
                        }
                      >
                        <Trash2 size={15} aria-hidden="true" />
                        حذف السياسة
                      </button>
                    )}
                  </div>
                </div>

                <div className="policy-clauses-header">
                  <h3>بنود وقواعد السياسة ({activeDetail.sections.length})</h3>
                  <button
                    type="button"
                    className="policy-action-btn primary"
                    disabled={busy}
                    onClick={openAddClause}
                  >
                    <Plus size={16} aria-hidden="true" />
                    إضافة بند جديد
                  </button>
                </div>

                {!activeDetail.sections.length ? (
                  <div className="policy-empty-card">
                    <p>لا توجد بنود داخل هذه السياسة بعد.</p>
                    <button
                      type="button"
                      className="policy-action-btn primary"
                      onClick={openAddClause}
                    >
                      <Plus size={16} aria-hidden="true" />
                      إضافة أول بند
                    </button>
                  </div>
                ) : (
                  <div className="policy-clauses-list">
                    {activeDetail.sections.map((section, idx) => {
                      const cannotDeleteLastSystem =
                        activeDetail.is_system &&
                        activeDetail.sections.length <= 1;
                      return (
                        <article
                          className="clause-card"
                          key={section.section_id}
                        >
                          <div className="clause-card-head">
                            <div className="clause-card-title-wrap">
                              <span className="clause-index-badge">
                                {idx + 1}
                              </span>
                              <h4 className="clause-card-title">
                                {section.title}
                              </h4>
                            </div>
                            <div className="clause-card-actions">
                              <button
                                type="button"
                                className="icon-mini-btn"
                                aria-label={`تحريك البند ${section.title} لأعلى`}
                                title="تحريك لأعلى"
                                disabled={busy || idx === 0}
                                onClick={() => void moveClause(section, -1)}
                              >
                                <ArrowUp size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="icon-mini-btn"
                                aria-label={`تحريك البند ${section.title} لأسفل`}
                                title="تحريك لأسفل"
                                disabled={
                                  busy ||
                                  idx === activeDetail.sections.length - 1
                                }
                                onClick={() => void moveClause(section, 1)}
                              >
                                <ArrowDown size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="icon-mini-btn"
                                aria-label={`تعديل البند ${section.title}`}
                                title="تعديل البند"
                                disabled={busy}
                                onClick={() => openEditClause(section)}
                              >
                                <Edit3 size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="icon-mini-btn danger"
                                aria-label={`حذف البند ${section.title}`}
                                title={
                                  cannotDeleteLastSystem
                                    ? 'يجب الإبقاء على بند واحد على الأقل في السياسة الأساسية'
                                    : 'حذف البند'
                                }
                                disabled={busy || cannotDeleteLastSystem}
                                onClick={() =>
                                  setConfirmDelete({
                                    kind: 'section',
                                    policyId: activeDetail.policy_id,
                                    section,
                                  })
                                }
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                          <FormattedClauseBody content={section.content} />
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </section>
        </div>
      )}

      {/* Create Policy Modal */}
      <ModalDialog
        open={createOpen}
        busy={busy}
        title="إضافة سياسة جديدة"
        onClose={() => setCreateOpen(false)}
      >
        <form
          className="policy-modal-form"
          onSubmit={(e) => void submitCreatePolicy(e)}
        >
          {createError ? <Failure error={createError} /> : null}
          <Field label="عنوان السياسة" name="title" errors={createFieldErrors}>
            <input
              type="text"
              required
              minLength={2}
              maxLength={150}
              placeholder="مثال: سياسة نقاط الولاء"
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
            />
          </Field>
          <div className="policy-modal-row">
            <Field
              label="المعرّف البرمجي (Slug)"
              name="slug"
              errors={createFieldErrors}
            >
              <input
                type="text"
                dir="ltr"
                required
                minLength={2}
                maxLength={80}
                pattern="^[a-z0-9]+(-[a-z0-9]+)*$"
                placeholder="loyalty-policy"
                value={createSlug}
                onChange={(e) =>
                  setCreateSlug(
                    e.target.value.toLowerCase().replace(/\s+/g, '-'),
                  )
                }
              />
            </Field>
            <CustomSelect
              label="التصنيف"
              size="sm"
              value={createCategory}
              disabled={busy}
              options={[
                {
                  value: 'operational',
                  label: 'سياسة تشغيلية',
                  description: 'التوصيل، الدفع، الإلغاء، والخدمات',
                  dotColor: '#2563eb',
                },
                {
                  value: 'legal',
                  label: 'مستند قانوني',
                  description: 'الخصوصية، الشروط، وحذف الحساب',
                  dotColor: '#008657',
                },
              ]}
              onChange={(next) => setCreateCategory(next as PolicyCategory)}
            />
          </div>
          <p className="policy-field-hint">
            يُستخدم المعرّف (Slug) في رابط الويب العام وفي استدعاء تطبيق الموبايل
            (أحرف إنجليزية صغيرة وأرقام وشرطات فقط).
          </p>
          <Field
            label="وصف مختصر للسياسة"
            name="summary"
            errors={createFieldErrors}
          >
            <textarea
              required
              minLength={5}
              maxLength={500}
              rows={2}
              style={{ minHeight: '76px' }}
              placeholder="ملخّص قصير يظهر للمستخدم في قائمة السياسات."
              value={createSummary}
              onChange={(e) => setCreateSummary(e.target.value)}
            />
          </Field>
          <label className="policy-checkbox-row">
            <input
              type="checkbox"
              checked={createActive}
              onChange={(e) => setCreateActive(e.target.checked)}
            />
            نشر السياسة فورًا في تطبيق الموبايل والويب
          </label>

          <div className="policy-modal-divider">
            <p className="policy-modal-divider-title">
              البند الأول (اختياري — يمكنك إضافة المزيد من البنود لاحقًا)
            </p>
            <Field
              label="عنوان البند الأول"
              name="sections.0.title"
              errors={createFieldErrors}
            >
              <input
                type="text"
                required={hasFirstClauseDraft}
                minLength={hasFirstClauseDraft ? 2 : undefined}
                maxLength={200}
                placeholder="مثال: آلية اكتساب النقاط"
                value={createFirstTitle}
                onChange={(e) => setCreateFirstTitle(e.target.value)}
              />
            </Field>
            <Field
              label="نص البند الأول"
              name="sections.0.content"
              errors={createFieldErrors}
            >
              <textarea
                required={hasFirstClauseDraft}
                minLength={hasFirstClauseDraft ? 10 : undefined}
                maxLength={10000}
                placeholder="اكتب القاعدة بوضوح. استخدم سطرًا جديدًا للفقرات وابدأ السطر بـ (- ) للقوائم النقطية."
                value={createFirstContent}
                onChange={(e) => setCreateFirstContent(e.target.value)}
              />
            </Field>
          </div>

          <div className="policy-modal-footer">
            <button
              type="button"
              className="policy-action-btn"
              disabled={busy}
              onClick={() => setCreateOpen(false)}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="policy-action-btn primary"
              disabled={busy}
            >
              {busy ? 'جارٍ الحفظ…' : 'إنشاء السياسة'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit Policy Metadata Modal */}
      <ModalDialog
        open={editPolicyOpen}
        busy={busy}
        title="تعديل بيانات السياسة"
        onClose={() => setEditPolicyOpen(false)}
      >
        <form
          className="policy-modal-form"
          onSubmit={(e) => void submitEditPolicy(e)}
        >
          {editPolicyError ? <Failure error={editPolicyError} /> : null}
          <Field
            label="عنوان السياسة"
            name="title"
            errors={editPolicyFieldErrors}
          >
            <input
              type="text"
              required
              minLength={2}
              maxLength={150}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
            />
          </Field>
          <CustomSelect
            label="التصنيف"
            value={editCategory}
            disabled={busy}
            options={[
              {
                value: 'legal',
                label: 'مستند قانوني',
                description: 'الخصوصية، الشروط، وحذف الحساب',
                dotColor: '#008657',
              },
              {
                value: 'operational',
                label: 'سياسة تشغيلية',
                description: 'التوصيل، الدفع، الإلغاء، والخدمات',
                dotColor: '#2563eb',
              },
            ]}
            onChange={(next) => setEditCategory(next as PolicyCategory)}
          />
          <Field
            label="الوصف المختصر"
            name="summary"
            errors={editPolicyFieldErrors}
          >
            <textarea
              required
              minLength={5}
              maxLength={500}
              rows={3}
              style={{ minHeight: '90px' }}
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
            />
          </Field>
          {activeDetail && !activeDetail.is_system ? (
            <label className="policy-checkbox-row">
              <input
                type="checkbox"
                checked={editActive}
                onChange={(e) => setEditActive(e.target.checked)}
              />
              نشر السياسة في التطبيق والويب
            </label>
          ) : (
            <p className="policy-field-hint">
              هذه السياسة مطلوبة لامتثال متاجر التطبيقات وتبقى منشورة دائمًا.
            </p>
          )}
          <div className="policy-modal-footer">
            <button
              type="button"
              className="policy-action-btn"
              disabled={busy}
              onClick={() => setEditPolicyOpen(false)}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="policy-action-btn primary"
              disabled={busy}
            >
              {busy ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Add / Edit Clause Modal */}
      <ModalDialog
        open={clauseModal !== null}
        busy={busy}
        title={clauseModal?.mode === 'edit' ? 'تعديل البند' : 'إضافة بند جديد'}
        onClose={() => setClauseModal(null)}
      >
        <form
          className="policy-modal-form"
          onSubmit={(e) => void submitClause(e)}
        >
          {clauseError ? <Failure error={clauseError} /> : null}
          <Field label="عنوان البند" name="title" errors={clauseFieldErrors}>
            <input
              type="text"
              required
              minLength={2}
              maxLength={200}
              placeholder="مثال: رسوم التوصيل الشفافة"
              value={clauseTitle}
              onChange={(e) => setClauseTitle(e.target.value)}
            />
          </Field>
          <Field label="نص البند" name="content" errors={clauseFieldErrors}>
            <textarea
              required
              minLength={10}
              maxLength={10000}
              placeholder="اكتب تفاصيل البند بوضوح. استخدم سطرًا جديدًا للفقرات وابدأ السطر بـ (- ) لإنشاء نقاط."
              value={clauseContent}
              onChange={(e) => setClauseContent(e.target.value)}
            />
          </Field>
          <p className="policy-field-hint">
            نصيحة تنسيق: ابدأ أي سطر بشرطة ومسافة (<code>- </code>) ليظهر كنقطة
            منظمة في تطبيق الموبايل وصفحة الويب العامة.
          </p>
          <div className="policy-modal-footer">
            <button
              type="button"
              className="policy-action-btn"
              disabled={busy}
              onClick={() => setClauseModal(null)}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="policy-action-btn primary"
              disabled={busy}
            >
              {busy
                ? 'جارٍ الحفظ…'
                : clauseModal?.mode === 'edit'
                  ? 'حفظ التعديل'
                  : 'إضافة البند'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Confirm Delete Modal */}
      <ModalDialog
        open={confirmDelete !== null}
        busy={busy}
        title={
          confirmDelete?.kind === 'policy'
            ? 'تأكيد حذف السياسة'
            : 'تأكيد حذف البند'
        }
        onClose={() => setConfirmDelete(null)}
      >
        <p style={{ margin: 0, color: 'var(--p-muted)' }}>
          {confirmDelete?.kind === 'policy'
            ? `هل تريد حذف السياسة «${confirmDelete.policy.title}» بجميع بنودها نهائيًا؟ لا يمكن التراجع عن هذا الإجراء.`
            : confirmDelete
              ? `هل تريد حذف البند «${confirmDelete.section.title}» من هذه السياسة؟`
              : ''}
        </p>
        <div className="policy-modal-footer">
          <button
            type="button"
            className="policy-action-btn"
            disabled={busy}
            onClick={() => setConfirmDelete(null)}
          >
            تراجع
          </button>
          <button
            type="button"
            className="policy-action-btn danger"
            disabled={busy}
            onClick={() => void executeDelete()}
          >
            {busy ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
