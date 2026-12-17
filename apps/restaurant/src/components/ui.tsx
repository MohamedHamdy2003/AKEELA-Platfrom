import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Circle,
  ImageOff,
  Inbox,
  LoaderCircle,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import {
  translateFieldLabel,
  translateFieldReason,
} from '@akeela/portal/error-messages';
import { ApiError, errorMessage } from '../lib/api';
import type { Meta, OrderStatus } from '../lib/models';
import { statuses, statusDescriptions } from '../lib/models';
import { Presence, useExiting } from './presence';

export function Notice({
  error,
  children,
}: {
  error?: unknown;
  children?: ReactNode;
}) {
  return (
    <Presence duration="--motion-feedback">
      {error || children ? (
        <NoticeContent error={error}>{children}</NoticeContent>
      ) : null}
    </Presence>
  );
}
function NoticeContent({
  error,
  children,
}: {
  error?: unknown;
  children?: ReactNode;
}) {
  const exiting = useExiting();
  return (
    <div
      className={error ? 'notice error' : 'notice success'}
      data-exiting={exiting ? true : undefined}
      role={error ? 'alert' : 'status'}
    >
      {children || errorMessage(error)}
    </div>
  );
}
export function Field({
  label,
  error,
  hint,
  inputAction,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
  hint?: string;
  inputAction?: ReactNode;
}) {
  const id = useId();
  const input = (
    <input
      id={id}
      {...props}
      aria-labelledby={id + '-label'}
      aria-invalid={!!error}
      aria-describedby={error || hint ? id + '-hint' : undefined}
    />
  );
  return (
    <div className="field">
      <label id={id + '-label'} htmlFor={id}>
        {label}
      </label>
      {inputAction ? (
        <div className="field-control">
          {input}
          {inputAction}
        </div>
      ) : (
        input
      )}
      {(error || hint) && (
        <small id={id + '-hint'} className={error ? 'field-error' : ''}>
          {error || hint}
        </small>
      )}
    </div>
  );
}
export function Check({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="check">
      <input type="checkbox" {...props} />
      <span>{label}</span>
    </label>
  );
}
export function TextArea({
  label,
  name,
  value,
  onChange,
  disabled,
  error,
  hint,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <label className="field full" htmlFor={id}>
      <span id={id + '-label'}>{label}</span>
      <textarea
        id={id}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={10000}
        rows={4}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error || hint ? id + '-hint' : undefined}
      />
      {(error || hint) && (
        <small id={id + '-hint'} className={error ? 'field-error' : ''}>
          {error || hint}
        </small>
      )}
    </label>
  );
}
export function FieldErrors({ error }: { error: unknown }) {
  if (!(error instanceof ApiError) || !Object.keys(error.fields).length)
    return null;
  return (
    <ul className="field-errors">
      {Object.entries(error.fields).map(([field, values]) => (
        <li key={field}>
          <strong>{translateFieldLabel(field)}</strong>:{' '}
          {values
            .map((reason) => translateFieldReason(field, reason))
            .join(' ')}
        </li>
      ))}
    </ul>
  );
}
export function Loading() {
  return (
    <div
      className="panel-skeleton"
      role="status"
      aria-label="جارٍ التحميل"
      aria-busy="true"
    >
      <div className="skeleton-line sk-head" />
      <div className="skeleton-line" />
      <div className="skeleton-line sk-mid" />
      <div className="skeleton-line sk-short" />
    </div>
  );
}
export function ButtonContent({
  busy,
  children,
  pending = 'جارٍ التنفيذ…',
}: {
  busy: boolean;
  children: ReactNode;
  pending?: string;
}) {
  return (
    <span className="button-content" aria-live="polite" aria-atomic="true">
      <span className="button-rest" aria-hidden={busy ? true : undefined}>
        {children}
      </span>
      {busy && (
        <span className="button-progress">
          <LoaderCircle size={19} className="spin" aria-hidden="true" />
          <span className="sr-only">{pending}</span>
        </span>
      )}
    </span>
  );
}
export function TableSkeleton({
  rows = 5,
  columns = 5,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <div
      className="table-scroll table-skeleton"
      role="status"
      aria-label="جارٍ تحميل البيانات"
      aria-busy="true"
    >
      <table aria-hidden="true">
        <thead>
          <tr>
            {Array.from({ length: columns }, (_, column) => (
              <th key={column}>
                <span className="skeleton-line" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row}>
              {Array.from({ length: columns }, (_, column) => (
                <td key={column}>
                  <span className="skeleton-line" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Empty({
  children = 'لا توجد نتائج بعد.',
}: {
  children?: ReactNode;
}) {
  return (
    <div className="state">
      <Inbox size={38} strokeWidth={1.4} />
      <h3>{children}</h3>
      <p>ستظهر البيانات هنا عندما تصبح متاحة.</p>
    </div>
  );
}
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <div className="state">
      <Notice error={error} />
      <button className="button secondary" onClick={retry}>
        <RefreshCw size={18} />
        إعادة المحاولة
      </button>
    </div>
  );
}
export function Badge({ status }: { status: OrderStatus }) {
  const description = statusDescriptions[status] ?? statuses[status];
  return (
    <span
      className={`badge status-${status}`}
      tabIndex={0}
      data-tooltip={description}
    >
      {status === 'Delivered' ? (
        <svg
          width={13}
          height={13}
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path
            d="M18 6 7 17l-5-5"
            stroke="#ffffff"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m22 10-7.5 7.5L13 16"
            stroke="#ffffff"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : status === 'Cancelled' ? (
        <XCircle size={13} aria-hidden="true" />
      ) : (
        <Circle size={10} aria-hidden="true" />
      )}
      <span className="badge-label" key={status}>
        {statuses[status] ?? status}
      </span>
    </span>
  );
}
export function Activity({
  active,
  activeLabel = 'مفعّل',
  inactiveLabel = 'متوقف',
}: {
  active: boolean;
  activeLabel?: string;
  inactiveLabel?: string;
}) {
  return (
    <span className="activity-badge" data-active={active}>
      <span aria-hidden="true" />
      {active ? activeLabel : inactiveLabel}
    </span>
  );
}
export function RestaurantStatusToggle({
  isOpen,
  disabled,
  busy,
  onChange,
}: {
  isOpen: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (nextOpen: boolean) => void;
}) {
  return (
    <div className="profile-status-control">
      <div
        className="profile-status-seg"
        role="group"
        aria-label="حالة استقبال الطلبات"
        aria-busy={busy || undefined}
      >
        <button
          type="button"
          aria-pressed={isOpen}
          disabled={disabled || busy}
          onClick={() => onChange(true)}
        >
          <span className="profile-status-dot is-on" aria-hidden="true" />
          مفتوح
        </button>
        <button
          type="button"
          aria-pressed={!isOpen}
          disabled={disabled || busy}
          onClick={() => onChange(false)}
        >
          <span className="profile-status-dot is-off" aria-hidden="true" />
          مغلق
        </button>
      </div>
    </div>
  );
}
export function Picture({
  src,
  alt,
  className = '',
}: {
  src: string | null;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return src && !failed ? (
    <img
      src={src}
      alt={alt}
      className={'picture ' + className}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      role="img"
      aria-label="لا توجد صورة"
      className={'picture fallback ' + className}
    >
      <ImageOff size={24} strokeWidth={1.4} />
    </span>
  );
}
export function visiblePageNumbers(
  current: number,
  total: number,
): Array<number | 'ellipsis'> {
  const safeTotal = Math.max(1, total);
  const safeCurrent = Math.min(Math.max(1, current), safeTotal);
  if (safeTotal <= 5) {
    return Array.from({ length: safeTotal }, (_, idx) => idx + 1);
  }
  const pages = new Set<number>([1, safeTotal]);
  if (safeCurrent <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  } else if (safeCurrent >= safeTotal - 2) {
    pages.add(safeTotal - 3);
    pages.add(safeTotal - 2);
    pages.add(safeTotal - 1);
  } else {
    pages.add(safeCurrent - 1);
    pages.add(safeCurrent);
    pages.add(safeCurrent + 1);
  }
  const sorted = [...pages]
    .filter((p) => p >= 1 && p <= safeTotal)
    .sort((a, b) => a - b);
  const out: Array<number | 'ellipsis'> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i]! - sorted[i - 1]! > 1) {
      out.push('ellipsis');
    }
    out.push(sorted[i]!);
  }
  return out;
}
export function Pager({
  meta,
  onPage,
}: {
  meta?: Meta;
  onPage: (page: number) => void;
}) {
  if (!meta) return null;
  const lastPage = Math.max(1, meta.last_page || 1);
  const currentPage = Math.min(Math.max(1, meta.page || 1), lastPage);
  const perPage = Math.max(1, meta.per_page || 20);
  const start = meta.total > 0 ? (currentPage - 1) * perPage + 1 : 0;
  const end = meta.total > 0 ? Math.min(currentPage * perPage, meta.total) : 0;
  const pages = visiblePageNumbers(currentPage, lastPage);
  return (
    <div className="pager" role="region" aria-label="ترقيم الصفحات">
      <span className="pager-info">
        {meta.total > 0 ? (
          <>
            عرض{' '}
            <bdi>
              {start}–{end}
            </bdi>{' '}
            من <bdi>{meta.total}</bdi> · الصفحة <bdi>{currentPage}</bdi> من{' '}
            <bdi>{lastPage}</bdi>
          </>
        ) : (
          <>
            الصفحة <bdi>{currentPage}</bdi> من <bdi>{lastPage}</bdi> ·{' '}
            <bdi>0</bdi> نتيجة
          </>
        )}
      </span>
      <div className="pager-controls">
        <button
          type="button"
          className="pager-btn pager-arrow"
          aria-label="الصفحة السابقة"
          title="الصفحة السابقة"
          disabled={currentPage <= 1}
          onClick={() => onPage(currentPage - 1)}
        >
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        {pages.map((entry, idx) =>
          entry === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              className="pager-ellipsis"
              aria-hidden="true"
            >
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              className={`pager-btn pager-num${entry === currentPage ? ' is-current' : ''}`}
              aria-label={`صفحة ${entry}`}
              aria-current={entry === currentPage ? 'page' : undefined}
              onClick={() => {
                if (entry !== currentPage) onPage(entry);
              }}
            >
              <bdi>{entry}</bdi>
            </button>
          ),
        )}
        <button
          type="button"
          className="pager-btn pager-arrow"
          aria-label="الصفحة التالية"
          title="الصفحة التالية"
          disabled={currentPage >= lastPage}
          onClick={() => onPage(currentPage + 1)}
        >
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
export function PageHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
let openDialogCount = 0;
let savedBodyOverflow = '';

export function Dialog({
  title,
  titleBadge,
  children,
  onClose,
  drawer = false,
}: {
  title: string;
  titleBadge?: string;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const exiting = useExiting();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    let locked = false;
    if (exiting) {
      dialog.close();
    } else {
      if (!dialog.open) dialog.showModal();
      if (openDialogCount === 0) {
        savedBodyOverflow = document.body.style.overflow;
      }
      openDialogCount += 1;
      locked = true;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (locked) {
        openDialogCount = Math.max(0, openDialogCount - 1);
        if (openDialogCount === 0) {
          document.body.style.overflow = savedBodyOverflow;
        }
      }
      dialog.close();
    };
  }, [exiting]);
  return (
    <>
      {exiting && <div className="dialog-exit-backdrop" aria-hidden="true" />}
      <dialog
        ref={ref}
        className={drawer ? 'dialog drawer' : 'dialog'}
        data-exiting={exiting ? true : undefined}
        aria-labelledby={id}
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            const rect = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom
            )
              onClose();
          }
        }}
      >
        <header className="dialog-heading">
          <div className="dialog-heading-main">
            <h2 id={id}>{title}</h2>
            {titleBadge && (
              <span className="dialog-heading-id">
                <bdi>{titleBadge}</bdi>
              </span>
            )}
          </div>
          <button className="icon-button" aria-label="إغلاق" onClick={onClose}>
            <X />
          </button>
        </header>
        {children}
      </dialog>
    </>
  );
}
