import { LogoutConfirmation } from './logout-confirmation';
import {
  Component,
  useEffect,
  useRef,
  useState,
  createContext,
  useContext,
  useId,
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type HTMLAttributes,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Circle,
  ClipboardList,
  Clock,
  Building2,
  Eye,
  EyeOff,
  Headphones,
  UserRound,
  UserRoundCog,
  Home,
  LogOut,
  MapPin,
  Maximize2,
  Menu,
  MessageSquareText,
  Minimize2,
  ScrollText,
  ShoppingBag,
  Store,
  Truck,
  Users,
  Utensils,
  X,
  XCircle,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import logo from '@akeela/brand/logo.png';
import logoWebp from '@akeela/brand/logo.webp';
import brandIcon from '@akeela/brand/icon.png';
import brandIconWebp from '@akeela/brand/icon.webp';
import { ApiClient, ApiError, errorMessage } from './api';
import { isChunkLoadError, reloadOnceForChunkError } from './chunk-recovery';
import { normalizeOtpDigits, translateFieldReason } from './error-messages';
import {
  deliveryStatusDescriptions,
  deliveryStatuses,
  statuses,
  statusDescriptions,
  type Envelope,
  type Meta,
  type Order,
  type OrderStatus,
  type User,
} from './models';

export function ActivityBadge({
  active,
  activeLabel = 'نشط',
  inactiveLabel = 'غير نشط',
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

const cairoDateTimeFormatter = new Intl.DateTimeFormat('ar-EG', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Cairo',
});

export function money(value: string | null | undefined) {
  if (!value) return '0.00 EGP';
  const [whole = '0', fraction = '00'] = String(value).split('.');
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    '.' +
    fraction.slice(0, 2).padEnd(2, '0') +
    ' EGP'
  );
}
export function dateTime(value: string | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return cairoDateTimeFormatter.format(parsed);
}
export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      className={'notice ' + (error ? 'error' : '')}
      role={error ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <Notice error>
      {errorMessage(error)}{' '}
      {retry && (
        <button className="text-button" onClick={retry}>
          إعادة المحاولة
        </button>
      )}
    </Notice>
  );
}
export const FieldMessagesContext = createContext<
  (name: string, messages: string[]) => string[]
>((name, messages) =>
  messages.map((reason) => translateFieldReason(name, reason)),
);
const FORM_CONTROL_TAGS = new Set(['input', 'select', 'textarea']);
function enhanceFieldControl(
  nodes: ReactNode,
  controlId: string,
  hasError: boolean,
  errorId: string,
  state: { foundId: string | null },
  depth = 0,
): ReactNode {
  return Children.map(nodes, (child) => {
    if (!isValidElement(child)) return child;
    const tag = typeof child.type === 'string' ? child.type : '';
    const props = child.props as HTMLAttributes<HTMLElement> & {
      id?: string;
      children?: ReactNode;
    };
    if (FORM_CONTROL_TAGS.has(tag) && !state.foundId) {
      const resolvedId = props.id || controlId;
      state.foundId = resolvedId;
      return cloneElement(child as ReactElement<HTMLAttributes<HTMLElement>>, {
        id: resolvedId,
        'aria-invalid': hasError ? true : props['aria-invalid'],
        'aria-describedby': hasError ? errorId : props['aria-describedby'],
      });
    }
    if (depth < 2 && props.children !== undefined && !state.foundId) {
      const updated = enhanceFieldControl(
        props.children,
        controlId,
        hasError,
        errorId,
        state,
        depth + 1,
      );
      return cloneElement(
        child as ReactElement<{ children?: ReactNode }>,
        undefined,
        updated,
      );
    }
    return child;
  });
}
export function Field({
  label,
  name,
  errors,
  children,
}: {
  label: string;
  name?: string;
  errors?: Record<string, string[]>;
  children: ReactNode;
}) {
  const id = useId();
  const controlId = id + '-control';
  const errorId = id + '-error';
  const hasError = Boolean(name && errors?.[name]?.length);
  const messages = useContext(FieldMessagesContext);
  const state: { foundId: string | null } = { foundId: null };
  const enhanced = enhanceFieldControl(
    children,
    controlId,
    hasError,
    errorId,
    state,
  );
  return (
    <div className="field">
      {state.foundId ? (
        <label className="field-label" id={id} htmlFor={state.foundId}>
          {label}
        </label>
      ) : (
        <span className="field-label" id={id}>
          {label}
        </span>
      )}
      {enhanced}
      {hasError && (
        <small id={errorId} className="field-error">
          {messages(name!, errors![name!]!).join(' ')}
        </small>
      )}
    </div>
  );
}
export function Badge({
  status,
  delivery = false,
}: {
  status: OrderStatus;
  delivery?: boolean;
}) {
  const label =
    (delivery ? deliveryStatuses[status] : statuses[status]) ?? status;
  const description =
    (delivery
      ? deliveryStatusDescriptions[status]
      : statusDescriptions[status]) ?? label;
  return (
    <span className={'badge ' + status} tabIndex={0} data-tooltip={description}>
      {status === 'Delivered' ? (
        <svg
          width={12}
          height={12}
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
        <XCircle size={11} aria-hidden="true" />
      ) : (
        <Circle size={10} aria-hidden="true" />
      )}
      {label}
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
  change,
}: {
  meta?: Meta;
  change: (page: number) => void;
}) {
  if (!meta) return null;
  const lastPage = Math.max(1, meta.last_page || 1);
  const currentPage = Math.min(Math.max(1, meta.page || 1), lastPage);
  const perPage = Math.max(1, meta.per_page || 10);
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
          onClick={() => change(currentPage - 1)}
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
                if (entry !== currentPage) change(entry);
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
          onClick={() => change(currentPage + 1)}
        >
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
export function Loading() {
  return (
    <div
      className="skeleton"
      aria-label="جار التحميل"
      aria-busy="true"
      role="status"
    >
      <div className="sk-bar sk-title" />
      <div className="sk-bar sk-line" />
      <div className="sk-bar sk-line sk-short" />
    </div>
  );
}
export function TableSkeleton({
  rows = 6,
  columns = 5,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <div
      className="panel portal-table-skeleton"
      aria-label="جار التحميل"
      aria-busy="true"
      role="status"
    >
      <div className="table-scroll">
        <table aria-hidden="true">
          <thead>
            <tr>
              {Array.from({ length: columns }, (_, col) => (
                <th key={col}>
                  <span className="sk-bar sk-head" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, row) => (
              <tr key={row}>
                {Array.from({ length: columns }, (_, col) => (
                  <td key={col}>
                    <span
                      className={
                        'sk-bar ' +
                        (col === columns - 1
                          ? 'sk-action'
                          : col === 2
                            ? 'sk-pill'
                            : (row + col) % 2 === 0
                              ? 'sk-cell'
                              : 'sk-cell sk-narrow')
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
export function DetailSkeleton() {
  return (
    <div
      className="portal-detail-skeleton"
      aria-label="جار التحميل"
      aria-busy="true"
      role="status"
    >
      <div className="sk-row-between">
        <span className="sk-bar sk-id" />
        <span className="sk-bar sk-pill" />
      </div>
      <div className="sk-bar sk-line sk-short" />
      <div className="sk-section">
        <div className="sk-bar sk-subhead" />
        <div className="sk-bar sk-line" />
        <div className="sk-bar sk-line sk-medium" />
      </div>
      <div className="sk-section">
        <div className="sk-bar sk-subhead" />
        <div className="sk-bar sk-line" />
        <div className="sk-bar sk-line sk-short" />
      </div>
      <div className="sk-bar sk-total" />
    </div>
  );
}
export function useResource<T>(
  api: ApiClient,
  path: string | null,
  revision = 0,
) {
  const [state, setState] = useState<{
      path: string | null;
      result: Envelope<T> | null;
    }>(() => {
      const cached = path ? api.readCached<T>(path) : null;
      return cached ? { path, result: cached } : { path: null, result: null };
    }),
    [error, setError] = useState<unknown>(null),
    [loading, setLoading] = useState(() =>
      Boolean(path && !api.readCached<T>(path)),
    ),
    [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    if (!path) {
      setState({ path: null, result: null });
      setLoading(false);
      return () => controller.abort();
    }
    const cached = api.readCached<T>(path);
    if (cached) {
      setState({ path, result: cached });
      setLoading(false);
    } else {
      setLoading(true);
    }
    void api
      .request<T>(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setError(null);
          setState({ path, result: value });
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, path, revision, tick]);
  useEffect(() => {
    if (!path || !error) return;
    const isRecoverable =
      error instanceof ApiError &&
      (error.code === 'NETWORK' ||
        error.code === 'REQUEST_TIMEOUT' ||
        error.status === 502 ||
        error.status === 503 ||
        error.status === 504);
    if (!isRecoverable) return;
    const retry = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      setTick((n) => n + 1);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', retry);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', retry);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', retry);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', retry);
      }
    };
  }, [path, error]);
  const cachedNow = path ? api.readCached<T>(path) : null;
  const result = state.path === path ? state.result : cachedNow;
  const isLoading =
    loading || (Boolean(path) && !result && state.path !== path && !error);
  return {
    result,
    error,
    loading: isLoading,
    active: Boolean(path),
    reload: () => setTick((n) => n + 1),
  };
}
export function ResourceState({
  resource,
  children,
  empty = false,
  skeleton,
}: {
  resource: {
    result: unknown;
    error: unknown;
    loading: boolean;
    active?: boolean;
    reload: () => void;
  };
  children: ReactNode;
  empty?: boolean;
  skeleton?: ReactNode;
}) {
  if (resource.error)
    return <Failure error={resource.error} retry={resource.reload} />;
  if (!resource.result && (resource.loading || resource.active))
    return <>{skeleton ?? <Loading />}</>;
  if (empty)
    return (
      <div className="empty">
        <Circle size={26} />
        <h3>لا توجد نتائج بهذه الخيارات</h3>
        <p>ستظهر البيانات هنا عند توفرها.</p>
      </div>
    );
  return (
    <>
      {resource.loading && (
        <span className="updating" role="status">
          جار تحديث البيانات…
        </span>
      )}
      {children}
    </>
  );
}
export function PageTitle({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="page-title">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </header>
  );
}
export function Confirm({
  label,
  description,
  run,
  danger = false,
  done,
}: {
  label: string;
  description: string;
  run: () => Promise<unknown>;
  danger?: boolean;
  done: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    pending = useRef(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  return (
    <>
      <button
        type="button"
        className={'button ' + (danger ? 'danger' : 'primary')}
        onClick={() => {
          setError(null);
          dialog.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog
        ref={dialog}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <div className="dialog-head">
          <h2>{label}</h2>
          <button
            type="button"
            aria-label="إغلاق"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p>{description}</p>
        {!!error && <Failure error={error} />}
        <div className="actions">
          <button
            type="button"
            className={'button ' + (danger ? 'danger' : 'primary')}
            disabled={busy}
            onClick={() => {
              if (pending.current) return;
              pending.current = true;
              setBusy(true);
              setError(null);
              void run()
                .then(() => {
                  dialog.current?.close();
                  done();
                })
                .catch((cause) => {
                  setError(cause);
                })
                .finally(() => {
                  pending.current = false;
                  setBusy(false);
                });
            }}
          >
            {busy ? 'جار التنفيذ…' : 'تأكيد'}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            رجوع
          </button>
        </div>
      </dialog>
    </>
  );
}
const navIcons: Record<string, typeof Home> = {
  home: Home,
  restaurants: Utensils,
  users: Users,
  companies: Truck,
  orders: ClipboardList,
  policies: ScrollText,
  support: Headphones,
  drivers: Users,
  profile: Building2,
  account: UserRound,
};
function brandMonogram(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'AK';
  const words = cleaned.split(/\s+/).filter(Boolean);
  const meaningful =
    words.length > 1 && ['شركة', 'مؤسسة', 'مجموعة'].includes(words[0]!)
      ? words.slice(1)
      : words;
  if (meaningful.length >= 2) {
    return (
      meaningful[0]!.slice(0, 1) + meaningful[1]!.slice(0, 1)
    ).toUpperCase();
  }
  return meaningful[0]!.slice(0, 2).toUpperCase();
}
function isLatinName(name: string): boolean {
  return /[A-Za-z]/.test(name) && !/[\u0600-\u06FF]/.test(name);
}
export function Shell({
  user,
  appName,
  theme,
  navigation,
  route,
  navigate,
  onPrefetch,
  status,
  logout,
  forceLocalLogout,
  brandIdentity,
  children,
}: {
  user: User;
  appName: string;
  theme: 'admin' | 'delivery';
  navigation: Array<[string, string]>;
  route: string;
  navigate: (key: string) => void;
  onPrefetch?: (key: string) => void;
  status: string;
  logout: () => Promise<void>;
  forceLocalLogout?: () => void;
  brandIdentity?: {
    name: string;
    subtitle?: string;
    onClick?: () => void;
  };
  children: ReactNode;
}) {
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [compact, setCompact] = useState(
    () => window.matchMedia('(max-width: 960px)').matches,
  );
  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)');
    const update = () => {
      setCompact(media.matches);
      setDrawer(false);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const drawerRef = useRef<HTMLElement>(null);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const logoutTrigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const syncFullscreen = () => {
      setFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () =>
      document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }
  useEffect(() => {
    if (!drawer) return;
    const old = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    drawerRef.current
      ?.querySelector<HTMLButtonElement>('.drawer-close')
      ?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(false);
      if (event.key === 'Tab') {
        const elements = [
          ...(drawerRef.current?.querySelectorAll<HTMLButtonElement>(
            'button:not([disabled])',
          ) ?? []),
        ].filter((element) => element.offsetParent !== null);
        const first = elements[0],
          last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        }
        if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      document.body.style.overflow = overflow;
      old?.focus();
    };
  }, [drawer]);
  return (
    <div
      className="portal portal-shell"
      data-portal={theme}
      data-sidebar-collapsed={collapsed}
      data-fullscreen={fullscreen || undefined}
    >
      <button
        className="skip-link"
        onClick={() => document.getElementById('main-content')?.focus()}
      >
        انتقل للمحتوى
      </button>
      {drawer && (
        <button
          className="drawer-backdrop"
          aria-label="إغلاق القائمة"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside
        ref={drawerRef}
        className={'sidebar ' + (drawer ? 'open' : '')}
        inert={compact && !drawer}
        aria-hidden={compact && !drawer ? true : undefined}
      >
        <div className="wordmark">
          <picture>
            <source srcSet={logoWebp} type="image/webp" />
            <img
              className="sidebar-wordmark"
              src={logo}
              alt="AKEELA"
              width="92"
              height="92"
              decoding="async"
            />
          </picture>
          <picture>
            <source srcSet={brandIconWebp} type="image/webp" />
            <img
              className="sidebar-mark"
              src={brandIcon}
              alt=""
              aria-hidden="true"
              width="38"
              height="38"
              loading="lazy"
              decoding="async"
            />
          </picture>
          <small className="brand-label">{appName}</small>
        </div>
        <button
          className="drawer-close"
          aria-label="إغلاق القائمة"
          onClick={() => setDrawer(false)}
        >
          <X />
        </button>
        <button
          className="sidebar-toggle"
          aria-label={
            collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'
          }
          aria-expanded={!collapsed}
          aria-controls="portal-navigation"
          title={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? (
            <PanelRightOpen size={19} aria-hidden="true" />
          ) : (
            <PanelRightClose size={19} aria-hidden="true" />
          )}
          <span className="nav-label">طي القائمة</span>
        </button>
        <nav id="portal-navigation" aria-label="القائمة الرئيسية">
          {navigation.map(([key, label]) => {
            const Icon = navIcons[key] ?? Home;
            return (
              <button
                key={key}
                aria-current={route === key ? 'page' : undefined}
                className={route === key ? 'active' : ''}
                aria-label={label}
                title={collapsed && !compact ? label : undefined}
                onClick={() => {
                  navigate(key);
                  setDrawer(false);
                }}
                onMouseEnter={onPrefetch ? () => onPrefetch(key) : undefined}
                onFocus={onPrefetch ? () => onPrefetch(key) : undefined}
              >
                <Icon size={19} aria-hidden="true" />
                <span className="nav-label">{label}</span>
              </button>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <button
            className="sidebar-logout"
            ref={logoutTrigger}
            aria-label="تسجيل الخروج"
            aria-haspopup="dialog"
            title={collapsed ? 'تسجيل الخروج' : undefined}
            onClick={() => {
              setDrawer(false);
              setLogoutOpen(true);
            }}
          >
            <LogOut size={18} aria-hidden="true" />
            <span className="nav-label">تسجيل الخروج</span>
          </button>
        </div>
      </aside>
      {logoutOpen && (
        <LogoutConfirmation
          appName={appName}
          confirm={logout}
          forceLocal={forceLocalLogout}
          closed={() => {
            setLogoutOpen(false);
            requestAnimationFrame(() => {
              (compact ? menuTrigger.current : logoutTrigger.current)?.focus();
            });
          }}
        />
      )}
      <div className="workspace" inert={compact && drawer}>
        <header className={'topbar' + (brandIdentity ? ' has-brand' : '')}>
          <div className="breadcrumb">
            <button
              type="button"
              className="fullscreen-toggle"
              aria-label={fullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
              aria-pressed={fullscreen}
              title={
                fullscreen
                  ? 'إنهاء ملء الشاشة (Esc)'
                  : 'عرض الصفحة بارتفاع كامل'
              }
              onClick={toggleFullscreen}
            >
              {fullscreen ? (
                <Minimize2 size={15} aria-hidden="true" />
              ) : (
                <Maximize2 size={15} aria-hidden="true" />
              )}
            </button>
            <button
              ref={menuTrigger}
              className="mobile-menu"
              aria-label="فتح القائمة"
              aria-expanded={drawer}
              aria-controls="portal-navigation"
              onClick={() => setDrawer(true)}
            >
              <Menu size={21} />
            </button>
            <span>{appName}</span>
            <span>/</span>
            <strong>{navigation.find(([key]) => key === route)?.[1]}</strong>
          </div>
          {brandIdentity && (
            <button
              type="button"
              className="topbar-brand"
              aria-label={`ملف الشركة: ${brandIdentity.name}`}
              title={brandIdentity.name}
              onClick={brandIdentity.onClick}
            >
              <span className="topbar-brand-crest" aria-hidden="true">
                {brandMonogram(brandIdentity.name)}
              </span>
              <span className="topbar-brand-text">
                <span
                  className={
                    'topbar-brand-name' +
                    (isLatinName(brandIdentity.name) ? ' is-latin' : '')
                  }
                >
                  <bdi>{brandIdentity.name}</bdi>
                </span>
                {brandIdentity.subtitle && (
                  <small className="topbar-brand-sub">
                    {brandIdentity.subtitle}
                  </small>
                )}
              </span>
            </button>
          )}
          <div className="account-tools">
            <span className={'connection ' + status} role="status">
              <i />
              {status === 'connected'
                ? 'متصل لحظيًا'
                : status === 'connecting'
                  ? 'جار الاتصال'
                  : 'غير متصل لحظيًا'}
            </span>
            <span className="avatar">{user.full_name.slice(0, 1)}</span>
            <span className="account-name">
              {user.full_name}
              {!brandIdentity && <small>{appName}</small>}
            </span>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="portal-main">
          {status === 'offline' && (
            <Notice>
              التحديث اللحظي غير متصل حاليًا؛ سيُعاد الاتصال وتحديث البيانات
              تلقائيًا فور عودة الشبكة.
            </Notice>
          )}
          <div className="portal-view" key={route} data-route={route}>
            {children}
          </div>
        </main>
        <footer className="workspace-footer">
          {brandIdentity
            ? `${brandIdentity.name.toUpperCase()} · مدعوم بواسطة AKEELA · التشغيل بتوقيت مصر · EGP`
            : 'AKEELA · التشغيل بتوقيت مصر · EGP'}
        </footer>
      </div>
    </div>
  );
}
export function AuthPage({
  api,
  title,
  theme,
  login,
  initialNotice = '',
}: {
  api: ApiClient;
  title: string;
  theme: 'admin' | 'delivery';
  login: (user: User) => void;
  initialNotice?: string;
}) {
  const [mode, setMode] = useState<'login' | 'verify' | 'forgot' | 'reset'>(
      'login',
    ),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [showPassword, setShowPassword] = useState(false),
    [otp, setOtp] = useState(''),
    [newPassword, setNewPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState(initialNotice),
    [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (initialNotice) setNotice(initialNotice);
  }, [initialNotice]);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const switchMode = (next: 'login' | 'verify' | 'forgot' | 'reset') => {
    setMode(next);
    setError(null);
    setNotice('');
    setOtp('');
    setShowPassword(false);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (trimmedEmail !== email) setEmail(trimmedEmail);
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      if (mode === 'login') {
        login(await api.login(trimmedEmail, password));
        return;
      }
      if (mode === 'verify') {
        await api.request('/auth/verify-email', {
          method: 'POST',
          public: true,
          body: { email: trimmedEmail, otp },
        });
        setMode('login');
        setOtp('');
        setShowPassword(false);
        setNotice('تم تأكيد البريد. سجّل الدخول للمتابعة.');
      }
      if (mode === 'forgot') {
        await api.request('/auth/forgot-password', {
          method: 'POST',
          public: true,
          body: { email: trimmedEmail },
        });
        setMode('reset');
        setOtp('');
        setNotice('إذا كان الحساب مؤهلًا فقد أُرسل رمز إلى البريد الإلكتروني.');
      }
      if (mode === 'reset') {
        await api.request('/auth/reset-password', {
          method: 'POST',
          public: true,
          body: { email: trimmedEmail, otp, new_password: newPassword },
        });
        setMode('login');
        setPassword('');
        setNewPassword('');
        setOtp('');
        setShowPassword(false);
        setNotice('تم تغيير كلمة المرور. سجّل الدخول من جديد.');
      }
    } catch (cause) {
      setError(cause);
      if (cause instanceof ApiError && cause.code === 'EMAIL_NOT_VERIFIED')
        setMode('verify');
    } finally {
      setBusy(false);
    }
  };
  const fields = error instanceof ApiError ? error.fields : {};
  return (
    <div className="portal auth-page" data-portal={theme}>
      <main className="auth-content">
        <div className="auth-card">
          <header className="auth-header">
            <picture className="auth-brand-mark">
              <source srcSet={logoWebp} type="image/webp" />
              <img
                className="auth-brand-logo"
                src={logo}
                alt="AKEELA"
                width="84"
                height="77"
                decoding="sync"
                fetchPriority="high"
              />
            </picture>
            <span className="auth-portal-badge">
              {theme === 'delivery' ? (
                <Truck size={14} strokeWidth={2} aria-hidden="true" />
              ) : (
                <UserRoundCog size={14} strokeWidth={2} aria-hidden="true" />
              )}
              {title}
            </span>
            <h1>
              {mode === 'login'
                ? 'مرحبًا بعودتك'
                : mode === 'verify'
                  ? 'تأكيد البريد الإلكتروني'
                  : mode === 'forgot'
                    ? 'استعادة الحساب'
                    : 'كلمة مرور جديدة'}
            </h1>
            {mode !== 'login' && (
              <p className="auth-subtitle">
                رمز التأكيد يُرسل إلى البريد الإلكتروني فقط.
              </p>
            )}
          </header>
          {notice && <Notice>{notice}</Notice>}
          {!!error && <Failure error={error} />}
          <form onSubmit={(event) => void submit(event)}>
            <fieldset disabled={busy}>
              <Field label="البريد الإلكتروني" name="email" errors={fields}>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@example.com"
                  required
                  autoComplete="email"
                  dir="ltr"
                  maxLength={254}
                />
              </Field>
              {mode === 'login' && (
                <Field label="كلمة المرور" name="password" errors={fields}>
                  <div className="auth-password-wrap">
                    <input
                      aria-label="كلمة المرور"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                      autoComplete="current-password"
                      maxLength={128}
                    />
                    <button
                      type="button"
                      className="auth-password-toggle"
                      aria-label={
                        showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'
                      }
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((value) => !value)}
                    >
                      {showPassword ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </Field>
              )}
              {(mode === 'verify' || mode === 'reset') && (
                <Field label="رمز التأكيد" name="otp" errors={fields}>
                  <input
                    value={otp}
                    onChange={(event) =>
                      setOtp(normalizeOtpDigits(event.target.value))
                    }
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    dir="ltr"
                  />
                </Field>
              )}
              {mode === 'reset' && (
                <Field
                  label="كلمة المرور الجديدة"
                  name="new_password"
                  errors={fields}
                >
                  <div className="auth-password-wrap">
                    <input
                      aria-label="كلمة المرور الجديدة"
                      type={showPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="auth-password-toggle"
                      aria-label={
                        showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'
                      }
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((value) => !value)}
                    >
                      {showPassword ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <small>8 أحرف على الأقل، تتضمن حرفًا ورقمًا.</small>
                </Field>
              )}
              <button className="button primary full" type="submit">
                {busy
                  ? 'جار التنفيذ…'
                  : mode === 'login'
                    ? 'تسجيل الدخول'
                    : mode === 'forgot'
                      ? 'إرسال رمز الاستعادة'
                      : 'تأكيد ومتابعة'}
                <ArrowLeft size={17} />
              </button>
            </fieldset>
          </form>
          {mode === 'login' ? (
            <div className="auth-links">
              <button type="button" onClick={() => switchMode('forgot')}>
                نسيت كلمة المرور؟
              </button>
              <button type="button" onClick={() => switchMode('verify')}>
                تأكيد البريد
              </button>
            </div>
          ) : (
            <div className="auth-links">
              <button
                type="button"
                disabled={busy}
                onClick={() => switchMode('login')}
              >
                العودة لتسجيل الدخول
              </button>
              {(mode === 'verify' || mode === 'reset') && (
                <button
                  type="button"
                  disabled={busy || cooldown > 0 || !email.trim()}
                  onClick={() => {
                    const trimmedEmail = email.trim();
                    setBusy(true);
                    setError(null);
                    void api
                      .request(
                        mode === 'verify'
                          ? '/auth/resend-verification'
                          : '/auth/forgot-password',
                        {
                          method: 'POST',
                          public: true,
                          body: { email: trimmedEmail },
                        },
                      )
                      .then(() => {
                        setCooldown(60);
                        setNotice('إذا كان الحساب مؤهلًا فقد أُرسل رمز جديد.');
                      })
                      .catch((cause) => {
                        setError(cause);
                        if (cause instanceof ApiError)
                          setCooldown(cause.retryAfter);
                      })
                      .finally(() => setBusy(false));
                  }}
                >
                  {cooldown
                    ? `إعادة الإرسال بعد ${cooldown} ث`
                    : 'إعادة إرسال الرمز'}
                </button>
              )}
            </div>
          )}
        </div>
        <p className="auth-note">
          {theme === 'admin'
            ? 'حساب الإدارة يُجهّز مسبقًا من إعدادات المنصة.'
            : 'حساب الشركة تنشئه إدارة المنصة.'}{' '}
          لا يوجد تسجيل عام هنا.
        </p>
      </main>
    </div>
  );
}
export class ErrorBoundary extends Component<
  {
    children: ReactNode;
    theme: 'admin' | 'delivery';
    resetKey?: string | number;
  },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    if (isChunkLoadError(error)) {
      reloadOnceForChunkError();
    }
  }
  componentDidUpdate(prevProps: {
    children: ReactNode;
    theme: 'admin' | 'delivery';
    resetKey?: string | number;
  }) {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main
        className="portal session-recovery"
        data-portal={this.props.theme}
        aria-label="خطأ غير متوقع"
      >
        <section className="session-recovery-panel">
          <h1>تعذّر عرض الصفحة</h1>
          <p className="muted">
            حدث خطأ غير متوقع أثناء عرض الواجهة. أعد تحميل الصفحة للمتابعة.
          </p>
          <div className="actions">
            <button
              className="button primary"
              type="button"
              onClick={() => window.location.reload()}
            >
              إعادة تحميل التطبيق
            </button>
            <button
              className="button"
              type="button"
              onClick={() => this.setState({ failed: false })}
            >
              إعادة المحاولة
            </button>
          </div>
        </section>
      </main>
    );
  }
}
function googleMapsUrl(latitude: string, longitude: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
}
export function OrderFacts({
  order,
  actions,
  driverName,
  delivery = false,
}: {
  order: Order;
  actions?: ReactNode;
  driverName?: string;
  delivery?: boolean;
}) {
  const totalQuantity = order.items.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  const itemsLabel =
    totalQuantity === 1
      ? 'صنف واحد'
      : totalQuantity === 2
        ? 'صنفان'
        : `${totalQuantity.toLocaleString('ar-EG')} أصناف`;

  return (
    <div className="order-facts">
      <section className="order-hero-card">
        <div className="detail-status">
          <Badge status={order.status} delivery={delivery} />
          <span className="order-hero-time">
            <Clock size={12} aria-hidden="true" />
            {dateTime(order.created_at)}
          </span>
        </div>
        {order.driver_id && (
          <div className="order-hero-meta">
            <span className="order-driver-chip">
              <Truck size={12} aria-hidden="true" />
              {driverName ?? `السائق ${order.driver_id}`}
            </span>
          </div>
        )}
      </section>

      <section className="order-card order-route-card">
        <div className="order-route-list">
          {order.pickup && (
            <div className="route-stop">
              <div className="route-rail" aria-hidden="true">
                <span className="route-dot pickup" />
                <span className="route-line" />
              </div>
              <div className="route-body">
                <div className="route-top">
                  <div className="route-inline-head">
                    <span className="route-label">
                      <Store size={12} aria-hidden="true" />
                      المطعم
                    </span>
                    <strong className="route-title">
                      {order.pickup.rest_title}
                    </strong>
                  </div>
                  <a
                    className="map-pill"
                    href={googleMapsUrl(
                      order.pickup.latitude,
                      order.pickup.longitude,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="فتح موقع المطعم على خرائط جوجل"
                    title="فتح على خرائط جوجل"
                  >
                    <MapPin size={12} aria-hidden="true" />
                    الخريطة
                  </a>
                </div>
                <p className="route-address">{order.pickup.rest_address}</p>
              </div>
            </div>
          )}

          <div className="route-stop">
            <div className="route-rail" aria-hidden="true">
              <span className="route-dot dropoff" />
            </div>
            <div className="route-body">
              <div className="route-top">
                <span className="route-label">
                  <MapPin size={12} aria-hidden="true" />
                  التوصيل
                </span>
                <a
                  className="map-pill"
                  href={googleMapsUrl(
                    order.delivery_latitude,
                    order.delivery_longitude,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="فتح عنوان التوصيل على خرائط جوجل"
                  title="فتح على خرائط جوجل"
                >
                  <MapPin size={12} aria-hidden="true" />
                  الخريطة
                </a>
              </div>
              <p className="route-address route-address-main">
                {order.customer_address}
              </p>
            </div>
          </div>
        </div>

        {order.notes && (
          <div className="order-note">
            <MessageSquareText size={14} aria-hidden="true" />
            <div>
              <span>ملاحظات العميل</span>
              <p>{order.notes}</p>
            </div>
          </div>
        )}
      </section>

      {actions}

      <section className="order-card order-receipt-card">
        <div className="order-card-head">
          <h3>
            <ShoppingBag size={14} aria-hidden="true" />
            الأصناف والفاتورة
          </h3>
          <span className="order-count-pill">{itemsLabel}</span>
        </div>

        <div className="order-receipt-list">
          {order.items.map((item) => (
            <div key={item.order_item_id} className="order-item">
              <div className="order-item-main">
                <strong>
                  {item.item_name} × {item.quantity}
                </strong>
                <bdi className="order-item-price">{money(item.subtotal)}</bdi>
              </div>
              <small className="order-item-unit">
                سعر الوحدة: <bdi>{money(item.unit_price)}</bdi>
              </small>
              {item.notes && (
                <div className="order-item-note">
                  <MessageSquareText size={12} aria-hidden="true" />
                  <span>{item.notes}</span>
                </div>
              )}
              {item.addons.length > 0 && (
                <div className="order-addons">
                  {item.addons.map((addon) => (
                    <div
                      key={addon.order_item_addon_id}
                      className="order-addon-row"
                    >
                      <span>
                        + {addon.addon_name} × {addon.quantity}
                      </span>
                      <bdi>{money(addon.subtotal)}</bdi>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="order-receipt-summary">
          <div className="key-value">
            <span>رسوم التوصيل</span>
            <bdi>{money(order.delivery_fee)}</bdi>
          </div>
          <div className="order-total">
            <strong>{delivery ? 'الإجمالي للتحصيل' : 'الإجمالي'}</strong>
            <strong>
              <bdi>{money(order.total_price)}</bdi>
            </strong>
          </div>
        </div>
      </section>

      {!delivery && (
        <footer className="order-meta-footer">
          <span>آخر تحديث: {dateTime(order.updated_at)}</span>
          {order.rest_id && (
            <span>
              المطعم: <bdi>#{order.rest_id}</bdi>
            </span>
          )}
          {order.company_id && (
            <span>
              شركة التوصيل: <bdi>#{order.company_id}</bdi>
            </span>
          )}
          {order.customer_id && (
            <span>
              معرّف العميل: <bdi>#{order.customer_id}</bdi>
            </span>
          )}
        </footer>
      )}
    </div>
  );
}
export function Metrics({
  items,
}: {
  items: Array<{
    label: string;
    value: number | null;
    icon?: ReactNode;
    status?: OrderStatus;
    tooltip?: string;
    active?: boolean;
    onClick?: () => void;
  }>;
}) {
  return (
    <div className="metrics">
      {items.map((item) => {
        const content = (
          <>
            <span className="metric-icon">
              {item.icon ?? <Check size={20} />}
            </span>
            <div>
              <span>{item.label}</span>
              <strong>
                {item.value === null ? '—' : item.value.toLocaleString('ar-EG')}
              </strong>
            </div>
          </>
        );
        return item.onClick ? (
          <button
            type="button"
            className={`metric clickable${item.active ? ' active' : ''}`}
            key={item.label}
            data-status={item.status}
            data-tooltip={item.tooltip}
            aria-pressed={Boolean(item.active)}
            onClick={item.onClick}
          >
            {content}
          </button>
        ) : (
          <div
            className="metric"
            key={item.label}
            data-status={item.status}
            data-tooltip={item.tooltip}
            tabIndex={item.tooltip ? 0 : undefined}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
