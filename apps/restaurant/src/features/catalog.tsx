import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check as CheckIcon,
  CheckCircle2,
  FolderOpen,
  Info,
  Layers,
  Link2,
  Minus,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
  Store,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { translateFieldReason } from '@akeela/portal/error-messages';
import {
  CustomSelect,
  type CustomSelectOption,
} from '@akeela/portal/custom-select';
import { api, ApiError, query } from '../lib/api';
import type {
  Addon,
  AddonScope,
  CatalogKind,
  CatalogRecord,
  Category,
  Offer,
  Product,
  ProductAddon,
} from '../lib/models';
import {
  cairoDate,
  cairoEndOfDayISO,
  cairoStartOfDayISO,
  formatDate,
  money,
  parseMoneyCents,
} from '../lib/format';
import { useResource } from '../lib/use-resource';
import { Presence } from '../components/presence';
import { ImagePicker } from '../components/image-picker';
import {
  CategorySelect,
  type CategoryOption,
} from '../components/category-select';
import {
  Activity,
  ButtonContent,
  Check,
  Dialog,
  Empty,
  Failure,
  Field,
  FieldErrors,
  Loading,
  Notice,
  PageHeading,
  Pager,
  Picture,
  TextArea,
  TableSkeleton,
} from '../components/ui';
import './catalog.css';

const config = {
  categories: {
    title: 'التصنيفات',
    singular: 'تصنيف',
    name: 'cat_title',
    id: 'cat_id',
    subtitle: 'رتّب قائمتك، وانقر على أي تصنيف لإدارة منتجاته.',
  },
  products: {
    title: 'المنتجات',
    singular: 'منتج',
    name: 'prod_name',
    id: 'prod_id',
    subtitle: 'كل تفاصيل قائمتك، بعناية.',
  },
  addons: {
    title: 'الإضافات',
    singular: 'إضافة',
    name: 'addon_name',
    id: 'addon_id',
    subtitle: 'تفاصيل صغيرة، وخيارات أكثر.',
  },
  offers: {
    title: 'العروض',
    singular: 'عرض',
    name: 'offer_title',
    id: 'offer_id',
    subtitle: 'عروض واضحة، في الوقت المناسب.',
  },
} as const;

type PoolFilter = 'all' | 'linked' | 'unlinked';
type AddonScopeFilter = 'all_scopes' | AddonScope;

type ConfirmState =
  | { kind: 'delete-category'; category: Category }
  | {
      kind: 'unlink-product';
      product: Product;
      categoryTitle?: string;
      reopenEditor?: boolean;
    }
  | { kind: 'delete-product'; product: Product; reopenEditor?: boolean }
  | { kind: 'delete-addon'; addon: Addon }
  | { kind: 'delete-offer'; offer: Offer };

function value(record: CatalogRecord, key: string): string {
  return String((record as unknown as Record<string, unknown>)[key] ?? '');
}

function countArabic(
  n: number,
  singular: string,
  dual: string,
  plural: string,
) {
  if (n === 0) return 'فارغ (0)';
  if (n === 1) return `1 ${singular}`;
  if (n === 2) return dual;
  if (n <= 10) return `${n} ${plural}`;
  return `${n} ${singular}`;
}

function AlertBanner({
  tone,
  children,
  action,
}: {
  tone: 'warning' | 'success' | 'info' | 'danger';
  children: ReactNode;
  action?: ReactNode;
}) {
  const Icon =
    tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle;
  return (
    <div
      className={`cat-alert is-${tone}`}
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
    >
      <div className="cat-alert-main">
        <Icon size={18} aria-hidden="true" />
        <p>{children}</p>
      </div>
      {action}
    </div>
  );
}

const ADDON_PRODUCTS_PER_PAGE = 8;

function visiblePageNumbers(
  current: number,
  total: number,
): Array<number | 'ellipsis'> {
  if (total <= 5) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = new Set<number>([1, total]);
  for (let p = current - 1; p <= current + 1; p++) {
    if (p >= 2 && p <= total - 1) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const out: Array<number | 'ellipsis'> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i]! - sorted[i - 1]! > 1) {
      out.push('ellipsis');
    }
    out.push(sorted[i]!);
  }
  return out;
}

export async function allPages<T>(
  path: string,
  signal?: AbortSignal,
): Promise<T[]> {
  const first = await api.request<T[]>(
    path + query({ page: 1, per_page: 100 }),
    {
      signal,
    },
  );
  const last = first.meta?.last_page ?? 1;
  if (last <= 1) return [...first.data];
  const rest = await Promise.all(
    Array.from({ length: last - 1 }, (_, i) =>
      api.request<T[]>(path + query({ page: i + 2, per_page: 100 }), {
        signal,
      }),
    ),
  );
  return [first.data, ...rest.map((r) => r.data)].flat();
}

export function Catalog({ kind }: { kind: CatalogKind }) {
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState('');
  const [pool, setPool] = useState<PoolFilter>('all');
  const [addonScopeFilter, setAddonScopeFilter] =
    useState<AddonScopeFilter>('all_scopes');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [poolCounts, setPoolCounts] = useState<{
    all: number;
    linked: number;
    unlinked: number;
  } | null>(null);
  const [addonScopeCounts, setAddonScopeCounts] = useState<{
    all_scopes: number;
    all: number;
    categories: number;
    products: number;
  } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [categoriesRev, setCategoriesRev] = useState(0);
  const [pickerError, setPickerError] = useState<unknown>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    null,
  );
  const [editing, setEditing] = useState<CatalogRecord | 'new' | null>(null);
  const [editorNotice, setEditorNotice] = useState('');
  const [editorScrollDanger, setEditorScrollDanger] = useState(false);
  const [linking, setLinking] = useState<Product | null>(null);
  const [movingProduct, setMovingProduct] = useState<{
    product: Product;
    mode: 'move' | 'link';
  } | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState('');
  const [detailsRev, setDetailsRev] = useState(0);
  const [managingCategoryProducts, setManagingCategoryProducts] =
    useState(false);
  const poolCountsRevRef = useRef(-1);
  const addonScopeCountsRevRef = useRef(-1);

  useEffect(() => {
    if (kind !== 'products') return;
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [kind, searchInput, debouncedSearch]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 5000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const unlinkedQuery =
    kind === 'products' && pool !== 'all'
      ? pool === 'unlinked'
        ? 'true'
        : 'false'
      : undefined;

  const resource = useResource<CatalogRecord[]>(
    '/restaurant/' +
      kind +
      query({
        page,
        per_page: 20,
        cat_id:
          kind === 'products' && pool !== 'unlinked' ? category : undefined,
        unlinked: unlinkedQuery,
        scope:
          kind === 'addons' && addonScopeFilter !== 'all_scopes'
            ? addonScopeFilter
            : undefined,
        search:
          kind === 'products' && debouncedSearch ? debouncedSearch : undefined,
      }),
  );

  const singlePagePoolCounts = useMemo(() => {
    if (
      kind !== 'products' ||
      pool !== 'all' ||
      category ||
      debouncedSearch ||
      page !== 1 ||
      resource.result?.meta?.last_page !== 1
    ) {
      return null;
    }
    const items = resource.result.data as Product[];
    const linked = items.filter((p) => Boolean(p.cat_id)).length;
    const unlinked = items.length - linked;
    return { all: items.length, linked, unlinked };
  }, [kind, pool, category, debouncedSearch, page, resource.result]);

  const singlePageAddonScopeCounts = useMemo(() => {
    if (
      kind !== 'addons' ||
      addonScopeFilter !== 'all_scopes' ||
      page !== 1 ||
      resource.result?.meta?.last_page !== 1
    ) {
      return null;
    }
    const items = resource.result.data as Addon[];
    let all = 0;
    let categoriesCount = 0;
    let productsCount = 0;
    for (const item of items) {
      const scope = item.scope ?? 'products';
      if (scope === 'all') all++;
      else if (scope === 'categories') categoriesCount++;
      else productsCount++;
    }
    return {
      all_scopes: items.length,
      all,
      categories: categoriesCount,
      products: productsCount,
    };
  }, [kind, addonScopeFilter, page, resource.result]);

  useEffect(() => {
    if (singlePagePoolCounts) {
      setPoolCounts(singlePagePoolCounts);
      if (!resource.loading) poolCountsRevRef.current = detailsRev;
    }
  }, [singlePagePoolCounts, resource.loading, detailsRev]);

  useEffect(() => {
    if (singlePageAddonScopeCounts) {
      setAddonScopeCounts(singlePageAddonScopeCounts);
      if (!resource.loading) addonScopeCountsRevRef.current = detailsRev;
    }
  }, [singlePageAddonScopeCounts, resource.loading, detailsRev]);

  const needsPoolCountsFetch =
    kind === 'products' &&
    !singlePagePoolCounts &&
    (pool !== 'all' ||
      Boolean(category) ||
      Boolean(debouncedSearch) ||
      page !== 1 ||
      (resource.result?.meta?.last_page ?? 0) > 1);

  useEffect(() => {
    if (!needsPoolCountsFetch || poolCountsRevRef.current === detailsRev) {
      return;
    }
    const controller = new AbortController();
    Promise.all([
      api.request<CatalogRecord[]>(
        '/restaurant/products' +
          query({ page: 1, per_page: 1, unlinked: 'false' }),
        { signal: controller.signal },
      ),
      api.request<CatalogRecord[]>(
        '/restaurant/products' +
          query({ page: 1, per_page: 1, unlinked: 'true' }),
        { signal: controller.signal },
      ),
    ])
      .then(([linkedRes, unlinkedRes]) => {
        if (controller.signal.aborted) return;
        const linked = linkedRes.meta?.total ?? linkedRes.data.length;
        const unlinked = unlinkedRes.meta?.total ?? unlinkedRes.data.length;
        poolCountsRevRef.current = detailsRev;
        setPoolCounts({ all: linked + unlinked, linked, unlinked });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPoolCounts(null);
      });
    return () => controller.abort();
  }, [needsPoolCountsFetch, detailsRev]);

  const needsAddonScopeCountsFetch =
    kind === 'addons' &&
    !singlePageAddonScopeCounts &&
    (addonScopeFilter !== 'all_scopes' ||
      page !== 1 ||
      (resource.result?.meta?.last_page ?? 0) > 1);

  useEffect(() => {
    if (
      !needsAddonScopeCountsFetch ||
      addonScopeCountsRevRef.current === detailsRev
    ) {
      return;
    }
    const controller = new AbortController();
    Promise.all([
      api.request<Addon[]>(
        '/restaurant/addons' + query({ page: 1, per_page: 1, scope: 'all' }),
        { signal: controller.signal },
      ),
      api.request<Addon[]>(
        '/restaurant/addons' +
          query({ page: 1, per_page: 1, scope: 'categories' }),
        { signal: controller.signal },
      ),
      api.request<Addon[]>(
        '/restaurant/addons' +
          query({ page: 1, per_page: 1, scope: 'products' }),
        { signal: controller.signal },
      ),
    ])
      .then(([allRes, catRes, prodRes]) => {
        if (controller.signal.aborted) return;
        const all = allRes.meta?.total ?? allRes.data.length;
        const categoriesCount = catRes.meta?.total ?? catRes.data.length;
        const productsCount = prodRes.meta?.total ?? prodRes.data.length;
        addonScopeCountsRevRef.current = detailsRev;
        setAddonScopeCounts({
          all_scopes: all + categoriesCount + productsCount,
          all,
          categories: categoriesCount,
          products: productsCount,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAddonScopeCounts(null);
      });
    return () => controller.abort();
  }, [needsAddonScopeCountsFetch, detailsRev]);

  const activePoolCounts =
    kind === 'products' ? (singlePagePoolCounts ?? poolCounts) : null;
  const activeAddonScopeCounts =
    kind === 'addons' ? (singlePageAddonScopeCounts ?? addonScopeCounts) : null;

  const cfg = config[kind];

  useEffect(() => {
    const last = resource.result?.meta?.last_page;
    if (last && page > last) setPage(Math.max(1, last));
  }, [resource.result?.meta?.last_page, page]);

  const singlePageCategories = useMemo(
    () =>
      kind === 'categories' &&
      page === 1 &&
      resource.result?.meta?.last_page === 1
        ? (resource.result.data as Category[])
        : null,
    [kind, page, resource.result],
  );
  const needsAllCategoriesFetch =
    kind === 'products' ||
    kind === 'addons' ||
    (kind === 'categories' &&
      !singlePageCategories &&
      Boolean(resource.result || !resource.loading));

  useEffect(() => {
    if (singlePageCategories) {
      setCategories(singlePageCategories);
      setCategoriesLoaded(true);
      setPickerError(null);
    }
  }, [singlePageCategories]);

  useEffect(() => {
    if (!needsAllCategoriesFetch) return;
    const controller = new AbortController();
    setPickerError(null);
    allPages<Category>('/restaurant/categories', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setCategories(rows);
          setCategoriesLoaded(true);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setPickerError(cause);
      });
    return () => controller.abort();
  }, [needsAllCategoriesFetch, categoriesRev]);

  const refreshAll = (message?: string) => {
    if (message) setFeedback(message);
    resource.reload();
    if (kind !== 'addons') setCategoriesRev((n) => n + 1);
    setDetailsRev((n) => n + 1);
  };

  async function executeConfirm() {
    if (!confirmState) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (confirmState.kind === 'delete-category') {
        await api.request(
          '/restaurant/categories/' + confirmState.category.cat_id,
          { method: 'DELETE' },
        );
        setConfirmState(null);
        setEditing(null);
        setSelectedCategoryId(null);
        refreshAll(
          `تم مسح التصنيف «${confirmState.category.cat_title}» وإعادة ضبط الترتيب تلقائياً.`,
        );
      } else if (confirmState.kind === 'unlink-product') {
        const response = await api.request<Product>(
          '/restaurant/products/' + confirmState.product.prod_id,
          { method: 'PATCH', body: { cat_id: null } },
        );
        const updatedProduct: Product = response.data ?? {
          ...confirmState.product,
          cat_id: null,
          is_active: false,
        };
        const shouldReopen = Boolean(confirmState.reopenEditor);
        setConfirmState(null);
        if (shouldReopen) {
          setEditorNotice(
            'تم فك ربط المنتج من التصنيف. يمكنك الآن مسحه نهائياً أو ربطه بتصنيف آخر.',
          );
          setEditorScrollDanger(true);
          setEditing(updatedProduct);
          refreshAll();
        } else {
          setEditing(null);
          refreshAll(
            `تم فك ربط «${confirmState.product.prod_name}» ونقله إلى قائمة المنتجات غير المربوطة (غير المفعّلة).`,
          );
        }
      } else if (confirmState.kind === 'delete-product') {
        await api.request(
          '/restaurant/products/' + confirmState.product.prod_id,
          { method: 'DELETE' },
        );
        setConfirmState(null);
        setEditing(null);
        refreshAll(
          `تم مسح المنتج «${confirmState.product.prod_name}» نهائياً مع الحفاظ على سجل الطلبات السابقة.`,
        );
      } else if (confirmState.kind === 'delete-addon') {
        await api.request('/restaurant/addons/' + confirmState.addon.addon_id, {
          method: 'DELETE',
        });
        setConfirmState(null);
        setEditing(null);
        refreshAll(
          `تم مسح الإضافة «${confirmState.addon.addon_name}» نهائياً مع الحفاظ على سجل الطلبات السابقة.`,
        );
      } else if (confirmState.kind === 'delete-offer') {
        await api.request('/restaurant/offers/' + confirmState.offer.offer_id, {
          method: 'DELETE',
        });
        setConfirmState(null);
        setEditing(null);
        refreshAll(
          `تم مسح العرض «${confirmState.offer.offer_title}» نهائياً مع الحفاظ على سجل الطلبات السابقة.`,
        );
      }
    } catch (cause) {
      setConfirmError(cause);
    } finally {
      setConfirmBusy(false);
    }
  }

  const selectedCategory =
    kind === 'categories' && selectedCategoryId
      ? (categories.find((c) => c.cat_id === selectedCategoryId) ??
        (resource.result?.data as Category[] | undefined)?.find(
          (c) => c.cat_id === selectedCategoryId,
        ) ??
        null)
      : null;

  const confirmDialogProps = (() => {
    if (!confirmState) return null;
    if (confirmState.kind === 'delete-category') {
      return {
        title: 'تأكيد مسح التصنيف',
        body: (
          <>
            هل أنت متأكد من مسح تصنيف{' '}
            <strong>«{confirmState.category.cat_title}»</strong> نهائياً؟ سيتم
            إعادة ضبط ترتيب باقي التصنيفات تلقائياً بشكل متسلسل.
          </>
        ),
        confirmLabel: 'مسح التصنيف نهائياً',
        confirmTone: 'danger' as const,
      };
    }
    if (confirmState.kind === 'unlink-product') {
      return {
        title: 'فك ربط المنتج من التصنيف',
        body: (
          <>
            سيتم إخراج <strong>«{confirmState.product.prod_name}»</strong>
            {confirmState.categoryTitle ? (
              <>
                {' '}
                من تصنيف <strong>«{confirmState.categoryTitle}»</strong>
              </>
            ) : null}{' '}
            ونقله إلى قائمة <strong>المنتجات غير المربوطة (غير المفعّلة)</strong>
            . لن يظهر المنتج للعملاء حتى يتم ربطه بتصنيف مرة أخرى
            {confirmState.reopenEditor
              ? '، وستُعاد فتح نافذة المنتج مباشرةً لإتاحة المسح النهائي أو التعديل.'
              : '، ويمكنك مسحه نهائياً من هناك.'}
          </>
        ),
        confirmLabel: 'تأكيد فك الربط',
        confirmTone: 'primary' as const,
      };
    }
    if (confirmState.kind === 'delete-product') {
      return {
        title: 'تأكيد مسح المنتج نهائياً',
        body: (
          <>
            هل أنت متأكد من مسح المنتج{' '}
            <strong>«{confirmState.product.prod_name}»</strong> نهائياً؟ لا يمكن
            التراجع عن هذا الإجراء. ستظل تفاصيل الطلبات السابقة محفوظة في
            التاريخ، وستُوقف أي إضافة كانت مربوطة بهذا المنتج وحده تلقائياً.
          </>
        ),
        confirmLabel: 'مسح المنتج نهائياً',
        confirmTone: 'danger' as const,
      };
    }
    if (confirmState.kind === 'delete-offer') {
      return {
        title: 'تأكيد مسح العرض نهائياً',
        body: (
          <>
            هل أنت متأكد من مسح العرض{' '}
            <strong>«{confirmState.offer.offer_title}»</strong> نهائياً؟ لا يمكن
            التراجع عن هذا الإجراء، مع بقاء سجل الطلبات السابقة محفوظاً بالكامل.
          </>
        ),
        confirmLabel: 'مسح العرض نهائياً',
        confirmTone: 'danger' as const,
      };
    }
    return {
      title: 'تأكيد مسح الإضافة نهائياً',
      body: (
        <>
          هل أنت متأكد من مسح الإضافة{' '}
          <strong>«{confirmState.addon.addon_name}»</strong> نهائياً؟ لا يمكن
          التراجع عن هذا الإجراء، مع بقاء سجل الطلبات السابقة محفوظاً بالكامل.
        </>
      ),
      confirmLabel: 'مسح الإضافة نهائياً',
      confirmTone: 'danger' as const,
    };
  })();

  if (kind === 'categories' && selectedCategory) {
    return (
      <>
        <CategoryDetailsView
          category={selectedCategory}
          revision={detailsRev}
          onBack={() => {
            setSelectedCategoryId(null);
            setManagingCategoryProducts(false);
            setFeedback('');
          }}
          onAddProducts={() => setManagingCategoryProducts(true)}
          onRequestDelete={() => {
            setConfirmError(null);
            setConfirmState({
              kind: 'delete-category',
              category: selectedCategory,
            });
          }}
          onRequestMove={(product) =>
            setMovingProduct({ product, mode: 'move' })
          }
          onRequestUnlink={(product) => {
            setConfirmError(null);
            setConfirmState({
              kind: 'unlink-product',
              product,
              categoryTitle: selectedCategory.cat_title,
            });
          }}
          feedback={feedback}
        />

        <Presence>
          {managingCategoryProducts && (
            <CategoryProductsDialog
              category={selectedCategory}
              categories={categories}
              onClose={() => setManagingCategoryProducts(false)}
              onChanged={(message) => refreshAll(message)}
            />
          )}
        </Presence>

        <Presence>
          {movingProduct && (
            <MoveProductDialog
              product={movingProduct.product}
              mode={movingProduct.mode}
              categories={categories}
              onClose={() => setMovingProduct(null)}
              onSaved={(targetTitle) => {
                const name = movingProduct.product.prod_name;
                setMovingProduct(null);
                refreshAll(`تم نقل «${name}» إلى تصنيف «${targetTitle}».`);
              }}
            />
          )}
        </Presence>

        <Presence>
          {confirmState && confirmDialogProps && (
            <ConfirmActionDialog
              title={confirmDialogProps.title}
              body={confirmDialogProps.body}
              confirmLabel={confirmDialogProps.confirmLabel}
              confirmTone={confirmDialogProps.confirmTone}
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executeConfirm}
              onClose={() => {
                if (!confirmBusy) {
                  setConfirmState(null);
                  setConfirmError(null);
                }
              }}
            />
          )}
        </Presence>
      </>
    );
  }

  return (
    <>
      <PageHeading
        title={cfg.title}
        subtitle={cfg.subtitle}
        action={
          <button
            className="button primary"
            onClick={() => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing('new');
            }}
          >
            <Plus size={19} />
            إضافة {cfg.singular}
          </button>
        }
      />

      {kind === 'products' && (
        <div className="cat-toolbar">
          <div
            className="cat-seg"
            role="group"
            aria-label="تصفية المنتجات حسب الربط"
          >
            <button
              type="button"
              aria-pressed={pool === 'all'}
              onClick={() => {
                setPool('all');
                setPage(1);
              }}
            >
              <span>كل المنتجات</span>
              {activePoolCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activePoolCounts.all}</bdi>
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={pool === 'linked'}
              onClick={() => {
                setPool('linked');
                setPage(1);
              }}
            >
              <span>مربوطة بتصنيف</span>
              {activePoolCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activePoolCounts.linked}</bdi>
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={pool === 'unlinked'}
              onClick={() => {
                setPool('unlinked');
                setCategory('');
                setPage(1);
              }}
            >
              <span>غير مربوطة (غير مفعّلة)</span>
              {activePoolCounts !== null && (
                <span
                  className="cat-seg-count"
                  data-tone={
                    activePoolCounts.unlinked > 0 ? 'warning' : 'neutral'
                  }
                >
                  <bdi>{activePoolCounts.unlinked}</bdi>
                </span>
              )}
            </button>
          </div>

          {pool !== 'unlinked' && (
            <CategorySelect
              label="التصنيف"
              hideLabel
              compact
              value={category}
              options={[
                { value: '', label: 'كل التصنيفات' },
                ...[...categories]
                  .sort((a, b) => a.display_order - b.display_order)
                  .map((c): CategoryOption => ({
                    value: c.cat_id,
                    label: c.cat_title,
                    order: c.display_order,
                    inactive: !c.is_active,
                    count: c.product_count,
                  })),
              ]}
              onChange={(next) => {
                setCategory(next);
                setPage(1);
              }}
            />
          )}

          <div className="cat-search">
            <Search size={16} className="cat-search-ico" aria-hidden="true" />
            <input
              type="search"
              className="cat-search-input"
              value={searchInput}
              placeholder="ابحث باسم المنتج…"
              aria-label="بحث في المنتجات"
              maxLength={150}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setDebouncedSearch(searchInput.trim());
                  setPage(1);
                }
              }}
            />
            {searchInput && (
              <button
                type="button"
                className="cat-search-clear"
                aria-label="مسح البحث"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                  setPage(1);
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {kind === 'addons' && (
        <div className="cat-toolbar">
          <div
            className="cat-seg"
            role="group"
            aria-label="تصفية الإضافات حسب النطاق"
          >
            <button
              type="button"
              aria-pressed={addonScopeFilter === 'all_scopes'}
              onClick={() => {
                setAddonScopeFilter('all_scopes');
                setPage(1);
              }}
            >
              <span>كل الإضافات</span>
              {activeAddonScopeCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activeAddonScopeCounts.all_scopes}</bdi>
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={addonScopeFilter === 'all'}
              onClick={() => {
                setAddonScopeFilter('all');
                setPage(1);
              }}
            >
              <span>كل المطعم</span>
              {activeAddonScopeCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activeAddonScopeCounts.all}</bdi>
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={addonScopeFilter === 'categories'}
              onClick={() => {
                setAddonScopeFilter('categories');
                setPage(1);
              }}
            >
              <span>حسب التصنيف</span>
              {activeAddonScopeCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activeAddonScopeCounts.categories}</bdi>
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={addonScopeFilter === 'products'}
              onClick={() => {
                setAddonScopeFilter('products');
                setPage(1);
              }}
            >
              <span>حسب المنتج</span>
              {activeAddonScopeCounts !== null && (
                <span className="cat-seg-count" data-tone="neutral">
                  <bdi>{activeAddonScopeCounts.products}</bdi>
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      <Notice error={pickerError} />
      <Notice>{feedback}</Notice>

      {kind === 'products' && pool === 'unlinked' && (
        <AlertBanner tone="warning">
          المنتجات غير المربوطة بأي تصنيف تكون غير مفعّلة تلقائياً ولا تظهر
          للعملاء. لتفعيل أي منتج اضغط على «ربط بتصنيف»، أو يمكنك مسحه نهائياً من
          هنا.
        </AlertBanner>
      )}

      <div className="panel table-panel">
        {!resource.result && resource.loading ? (
          <TableSkeleton columns={kind === 'offers' ? 6 : 5} />
        ) : !resource.result && resource.error ? (
          <Failure error={resource.error} retry={resource.reload} />
        ) : !resource.result?.data.length ? (
          <Empty>
            {kind === 'products' && debouncedSearch
              ? `لا توجد منتجات تطابق «${debouncedSearch}».`
              : kind === 'products' && pool === 'unlinked'
                ? 'لا توجد منتجات غير مربوطة حالياً.'
                : kind === 'products' && pool === 'linked'
                  ? 'لا توجد منتجات مربوطة بتصنيف حالياً.'
                  : kind === 'products' && category
                    ? 'لا توجد منتجات في هذا التصنيف حالياً.'
                    : kind === 'addons' && addonScopeFilter === 'all'
                      ? 'لا توجد إضافات على مستوى كل المطعم حالياً.'
                      : kind === 'addons' && addonScopeFilter === 'categories'
                        ? 'لا توجد إضافات مربوطة بتصنيفات حالياً.'
                        : kind === 'addons' && addonScopeFilter === 'products'
                          ? 'لا توجد إضافات مخصصة لمنتجات محددة حالياً.'
                          : `لم تُضف أي ${cfg.title} بعد.`}
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>
                    {kind === 'products' || kind === 'offers'
                      ? 'الصورة'
                      : 'الترتيب'}
                  </th>
                  <th>الاسم</th>
                  <th>{kind === 'categories' ? 'عدد المنتجات' : 'السعر'}</th>
                  {kind === 'offers' && <th>فترة العرض</th>}
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {resource.result.data.map((record, index) => {
                  const catRecord =
                    kind === 'categories' ? (record as Category) : null;
                  const prodRecord =
                    kind === 'products' ? (record as Product) : null;
                  const addonRecord =
                    kind === 'addons' ? (record as Addon) : null;
                  const offerRecord =
                    kind === 'offers' ? (record as Offer) : null;
                  const addonScope: AddonScope =
                    addonRecord?.scope ?? 'products';
                  const addonCatIds = addonRecord?.linked_category_ids ?? [];
                  const addonProdCount =
                    addonRecord?.linked_product_ids?.length ?? 0;
                  const addonCategoryNames = addonCatIds
                    .map(
                      (id) =>
                        categories.find((c) => c.cat_id === id)?.cat_title,
                    )
                    .filter((t): t is string => Boolean(t));

                  return (
                    <tr key={value(record, cfg.id)}>
                      <td>
                        {kind === 'products' || kind === 'offers' ? (
                          <Picture
                            src={value(
                              record,
                              kind === 'products'
                                ? 'prod_image_url'
                                : 'offer_image_url',
                            )}
                            alt={value(record, cfg.name)}
                          />
                        ) : catRecord ? (
                          <span className="cat-order-pill">
                            #{catRecord.display_order}
                          </span>
                        ) : (
                          String((page - 1) * 20 + index + 1).padStart(2, '0')
                        )}
                      </td>
                      <td>
                        {catRecord ? (
                          <button
                            type="button"
                            className="cat-title-btn"
                            onClick={() => {
                              setFeedback('');
                              setSelectedCategoryId(catRecord.cat_id);
                            }}
                          >
                            {catRecord.cat_title}
                          </button>
                        ) : (
                          <strong>{value(record, cfg.name)}</strong>
                        )}
                        {prodRecord &&
                          (prodRecord.cat_id ? (
                            <small className="cell-subtitle">
                              {
                                categories.find(
                                  (c) => c.cat_id === prodRecord.cat_id,
                                )?.cat_title
                              }
                            </small>
                          ) : (
                            <div>
                              <span className="cat-unlinked-tag">
                                <Unlink size={12} aria-hidden="true" />
                                غير مربوط بتصنيف
                              </span>
                            </div>
                          ))}
                        {addonRecord && (
                          <div>
                            {addonScope === 'all' ? (
                              <span className="addon-scope-tag is-all">
                                <Store size={12} aria-hidden="true" />
                                كل منتجات المطعم
                              </span>
                            ) : addonScope === 'categories' ? (
                              addonCatIds.length > 0 ? (
                                <span className="addon-scope-tag is-categories">
                                  <Layers size={12} aria-hidden="true" />
                                  {addonCategoryNames.length > 0
                                    ? addonCategoryNames.length <= 2
                                      ? addonCategoryNames.join('، ')
                                      : `${addonCategoryNames.slice(0, 2).join('، ')} +${addonCategoryNames.length - 2}`
                                    : countArabic(
                                        addonCatIds.length,
                                        'تصنيف',
                                        'تصنيفين',
                                        'تصنيفات',
                                      )}
                                </span>
                              ) : (
                                <span className="cat-unlinked-tag">
                                  <Unlink size={12} aria-hidden="true" />
                                  غير مربوطة بتصنيف
                                </span>
                              )
                            ) : addonProdCount > 0 ? (
                              <span className="addon-scope-tag is-products">
                                <Package size={12} aria-hidden="true" />
                                مربوطة بـ{' '}
                                {countArabic(
                                  addonProdCount,
                                  'منتج',
                                  'منتجين',
                                  'منتجات',
                                )}
                              </span>
                            ) : (
                              <span className="cat-unlinked-tag">
                                <Unlink size={12} aria-hidden="true" />
                                غير مربوطة بأي منتج
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        {catRecord ? (
                          <span
                            className={`cat-count-pill ${(catRecord.product_count ?? 0) === 0 ? 'is-empty' : 'is-linked'}`}
                          >
                            {(catRecord.product_count ?? 0) === 0
                              ? 'فارغ (0)'
                              : String(catRecord.product_count ?? 0)}
                          </span>
                        ) : (
                          <bdi>
                            {money(
                              value(
                                record,
                                kind === 'products'
                                  ? 'price'
                                  : kind === 'addons'
                                    ? 'addon_price'
                                    : 'real_price',
                              ),
                            )}
                          </bdi>
                        )}
                      </td>
                      {kind === 'offers' && (
                        <td className="date-cell">
                          {cairoDate(value(record, 'starts_at')) ===
                          cairoDate(value(record, 'expires_at')) ? (
                            <>
                              {formatDate(value(record, 'starts_at'))}
                              <small className="cell-subtitle">يوم واحد</small>
                            </>
                          ) : (
                            <>
                              {formatDate(value(record, 'starts_at'))}
                              <br />
                              {formatDate(value(record, 'expires_at'))}
                            </>
                          )}
                        </td>
                      )}
                      <td>
                        <Activity active={record.is_active} />
                      </td>
                      <td>
                        <div className="row-actions">
                          {catRecord && (
                            <button
                              className="button compact-sm secondary"
                              onClick={() => {
                                setFeedback('');
                                setSelectedCategoryId(catRecord.cat_id);
                              }}
                            >
                              <FolderOpen size={15} />
                              عرض المنتجات
                            </button>
                          )}
                          {prodRecord && !prodRecord.cat_id && (
                            <button
                              className="button compact-sm primary"
                              onClick={() =>
                                setMovingProduct({
                                  product: prodRecord,
                                  mode: 'link',
                                })
                              }
                            >
                              <Link2 size={15} />
                              ربط بتصنيف
                            </button>
                          )}
                          <button
                            className="button compact-sm secondary"
                            onClick={() => {
                              setEditorNotice('');
                              setEditorScrollDanger(false);
                              setEditing(record);
                            }}
                          >
                            تعديل
                          </button>
                          {prodRecord && (
                            <button
                              className="icon-button"
                              aria-label={'إضافات ' + prodRecord.prod_name}
                              title="إضافات المنتج"
                              onClick={() => setLinking(prodRecord)}
                            >
                              <SlidersHorizontal size={18} />
                            </button>
                          )}
                          {prodRecord && !prodRecord.cat_id && (
                            <button
                              className="button compact-sm danger-outline"
                              aria-label={'مسح ' + prodRecord.prod_name}
                              onClick={() => {
                                setConfirmError(null);
                                setConfirmState({
                                  kind: 'delete-product',
                                  product: prodRecord,
                                });
                              }}
                            >
                              <Trash2 size={15} />
                              مسح
                            </button>
                          )}
                          {addonRecord && (
                            <button
                              className="button compact-sm danger-outline"
                              aria-label={'مسح ' + addonRecord.addon_name}
                              onClick={() => {
                                setConfirmError(null);
                                setConfirmState({
                                  kind: 'delete-addon',
                                  addon: addonRecord,
                                });
                              }}
                            >
                              <Trash2 size={15} />
                              مسح
                            </button>
                          )}
                          {offerRecord && (
                            <button
                              className="button compact-sm danger-outline"
                              aria-label={'مسح ' + offerRecord.offer_title}
                              onClick={() => {
                                setConfirmError(null);
                                setConfirmState({
                                  kind: 'delete-offer',
                                  offer: offerRecord,
                                });
                              }}
                            >
                              <Trash2 size={15} />
                              مسح
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Pager meta={resource.result?.meta} onPage={setPage} />

      <Presence>
        {editing && (
          <CatalogEditor
            kind={kind}
            record={editing === 'new' ? null : editing}
            initialNotice={editorNotice}
            scrollToDangerZone={editorScrollDanger}
            allCategories={categories}
            categoriesLoaded={categoriesLoaded}
            onClose={() => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
            }}
            onSaved={() => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
              refreshAll();
            }}
            onRequestDeleteCategory={(cat) => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
              setConfirmError(null);
              setConfirmState({ kind: 'delete-category', category: cat });
            }}
            onOpenCategoryDetails={(cat) => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
              setSelectedCategoryId(cat.cat_id);
            }}
            onRequestUnlinkProduct={(product) => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
              setConfirmError(null);
              setConfirmState({
                kind: 'unlink-product',
                product,
                categoryTitle: categories.find(
                  (c) => c.cat_id === product.cat_id,
                )?.cat_title,
                reopenEditor: true,
              });
            }}
            onRequestDeleteProduct={(product) => {
              setEditorNotice('');
              setEditorScrollDanger(false);
              setEditing(null);
              setConfirmError(null);
              setConfirmState({
                kind: 'delete-product',
                product,
                reopenEditor: true,
              });
            }}
            onRequestDeleteAddon={(addon) => {
              setEditing(null);
              setConfirmError(null);
              setConfirmState({ kind: 'delete-addon', addon });
            }}
            onRequestDeleteOffer={(offer) => {
              setEditing(null);
              setConfirmError(null);
              setConfirmState({ kind: 'delete-offer', offer });
            }}
          />
        )}
      </Presence>

      <Presence>
        {linking && (
          <AddonLinks
            product={linking}
            categories={categories}
            onClose={() => setLinking(null)}
          />
        )}
      </Presence>

      <Presence>
        {movingProduct && (
          <MoveProductDialog
            product={movingProduct.product}
            mode={movingProduct.mode}
            categories={categories}
            onClose={() => setMovingProduct(null)}
            onSaved={(targetTitle) => {
              const name = movingProduct.product.prod_name;
              const wasLink = movingProduct.mode === 'link';
              setMovingProduct(null);
              refreshAll(
                wasLink
                  ? `تم ربط «${name}» بتصنيف «${targetTitle}» وتفعيله تلقائياً.`
                  : `تم نقل «${name}» إلى تصنيف «${targetTitle}».`,
              );
            }}
          />
        )}
      </Presence>

      <Presence>
        {confirmState && confirmDialogProps && (
          <ConfirmActionDialog
            title={confirmDialogProps.title}
            body={confirmDialogProps.body}
            confirmLabel={confirmDialogProps.confirmLabel}
            confirmTone={confirmDialogProps.confirmTone}
            busy={confirmBusy}
            error={confirmError}
            onConfirm={executeConfirm}
            onClose={() => {
              if (!confirmBusy) {
                const previousProduct =
                  (confirmState.kind === 'unlink-product' ||
                    confirmState.kind === 'delete-product') &&
                  confirmState.reopenEditor
                    ? confirmState.product
                    : null;
                setConfirmState(null);
                setConfirmError(null);
                if (previousProduct) {
                  setEditorNotice('');
                  setEditorScrollDanger(true);
                  setEditing(previousProduct);
                }
              }
            }}
          />
        )}
      </Presence>
    </>
  );
}

function CategoryDetailsView({
  category,
  revision,
  feedback,
  onBack,
  onAddProducts,
  onRequestDelete,
  onRequestMove,
  onRequestUnlink,
}: {
  category: Category;
  revision: number;
  feedback: string;
  onBack: () => void;
  onAddProducts: () => void;
  onRequestDelete: () => void;
  onRequestMove: (product: Product) => void;
  onRequestUnlink: (product: Product) => void;
}) {
  const [page, setPage] = useState(1);
  const productsRes = useResource<Product[]>(
    '/restaurant/products' +
      query({ cat_id: category.cat_id, page, per_page: 20 }),
  );
  const { reload } = productsRes;
  const prevRevisionRef = useRef(revision);

  useEffect(() => {
    setPage(1);
  }, [category.cat_id]);

  useEffect(() => {
    if (revision !== prevRevisionRef.current) {
      prevRevisionRef.current = revision;
      reload();
    }
  }, [revision, reload]);

  useEffect(() => {
    const last = productsRes.result?.meta?.last_page;
    if (last && page > last) setPage(Math.max(1, last));
  }, [productsRes.result?.meta?.last_page, page]);

  const products = productsRes.result?.data ?? [];
  const totalCount =
    productsRes.result?.meta?.total ??
    (productsRes.result ? products.length : (category.product_count ?? 0));
  const canDelete =
    !productsRes.loading && !productsRes.error && totalCount === 0;

  return (
    <>
      <div className="cat-details-bar">
        <div className="cat-details-head">
          <button type="button" className="cat-back-btn" onClick={onBack}>
            <ArrowRight size={16} />
            العودة إلى التصنيفات
          </button>
          <div className="cat-details-title">
            <h1>{category.cat_title}</h1>
            <span className="cat-order-pill">#{category.display_order}</span>
            <Activity active={category.is_active} />
            <span
              className={`cat-count-pill ${totalCount === 0 ? 'is-empty' : 'is-linked'}`}
            >
              {countArabic(totalCount, 'منتج', 'منتجين', 'منتجات')}
            </span>
          </div>
        </div>

        <div className="cat-details-actions">
          <button
            type="button"
            className="button primary"
            onClick={onAddProducts}
          >
            <Plus size={17} />
            إضافة منتجات
          </button>
          <button
            type="button"
            className="button danger"
            disabled={!canDelete}
            title={
              totalCount > 0
                ? 'لا يمكن مسح التصنيف قبل نقل أو فك ربط جميع المنتجات بداخله'
                : 'مسح التصنيف نهائياً'
            }
            onClick={onRequestDelete}
          >
            <Trash2 size={17} />
            مسح التصنيف
          </button>
        </div>
      </div>

      <Notice>{feedback}</Notice>

      {!productsRes.loading && !productsRes.error && (
        <AlertBanner tone={totalCount > 0 ? 'warning' : 'success'}>
          {totalCount > 0
            ? `لا يمكن مسح هذا التصنيف طالما يحتوي على ${countArabic(totalCount, 'منتج', 'منتجين', 'منتجات')}. انقل كل منتج إلى تصنيف آخر أو فك ربطه (لينتقل لقائمة المنتجات غير المربوطة / غير المفعّلة) وعندها سيتفعل زر المسح مباشرةً.`
            : 'هذا التصنيف فارغ تماماً الآن ولا يحتوي على أي منتجات. يمكنك مسحه نهائياً بأمان، وسيُعاد ضبط ترتيب باقي التصنيفات تلقائياً.'}
        </AlertBanner>
      )}

      <div className="panel table-panel">
        {!productsRes.result && productsRes.loading ? (
          <TableSkeleton columns={5} rows={4} />
        ) : !productsRes.result && productsRes.error ? (
          <Failure error={productsRes.error} retry={productsRes.reload} />
        ) : !products.length ? (
          <Empty>لا توجد منتجات في هذا التصنيف حالياً.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>الصورة</th>
                  <th>المنتج</th>
                  <th>السعر</th>
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.prod_id}>
                    <td>
                      <Picture
                        src={product.prod_image_url}
                        alt={product.prod_name}
                      />
                    </td>
                    <td>
                      <strong>{product.prod_name}</strong>
                      {product.prod_description && (
                        <small className="cell-subtitle">
                          {product.prod_description}
                        </small>
                      )}
                    </td>
                    <td>
                      <bdi>{money(product.price)}</bdi>
                    </td>
                    <td>
                      <Activity active={product.is_active} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button compact-sm secondary"
                          onClick={() => onRequestMove(product)}
                        >
                          <ArrowLeftRight size={15} />
                          نقل لتصنيف آخر
                        </button>
                        <button
                          type="button"
                          className="button compact-sm danger-outline"
                          onClick={() => onRequestUnlink(product)}
                        >
                          <Unlink size={15} />
                          فك الربط
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Pager meta={productsRes.result?.meta} onPage={setPage} />
    </>
  );
}

function CategoryProductsDialog({
  category,
  categories,
  onClose,
  onChanged,
}: {
  category: Category;
  categories: Category[];
  onClose: () => void;
  onChanged: (message?: string) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    allPages<Product>('/restaurant/products', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setProducts(rows);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [category.cat_id]);

  async function toggleProductInCategory(
    product: Product,
    addToCategory: boolean,
  ) {
    if (busyId) return;
    const prevProducts = products;
    const nextCatId = addToCategory ? category.cat_id : null;
    setProducts((current) =>
      current.map((item) =>
        item.prod_id === product.prod_id
          ? {
              ...item,
              cat_id: nextCatId,
              is_active: addToCategory
                ? product.cat_id
                  ? item.is_active
                  : true
                : false,
            }
          : item,
      ),
    );
    setBusyId(product.prod_id);
    setError(null);
    try {
      const response = await api.request<Product>(
        '/restaurant/products/' + product.prod_id,
        {
          method: 'PATCH',
          body: { cat_id: nextCatId },
        },
      );
      setProducts((current) =>
        current.map((item) =>
          item.prod_id === product.prod_id ? response.data : item,
        ),
      );
      onChanged(
        addToCategory
          ? `تمت إضافة «${product.prod_name}» إلى تصنيف «${category.cat_title}».`
          : `تم حذف «${product.prod_name}» من تصنيف «${category.cat_title}» ونقله إلى المنتجات غير المربوطة.`,
      );
    } catch (cause) {
      setProducts(prevProducts);
      setError(cause);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog
      title={`إدارة منتجات التصنيف: ${category.cat_title}`}
      onClose={() => {
        if (!busyId) onClose();
      }}
    >
      <Notice error={error} />
      <p className="cat-modal-copy">
        اختر المنتجات التي تريد إضافتها إلى تصنيف{' '}
        <strong>«{category.cat_title}»</strong> أو حذفها منه مباشرةً.
      </p>
      {loading ? (
        <Loading />
      ) : error && !products.length ? null : !products.length ? (
        <Empty>لا توجد منتجات لدى المطعم حالياً. أضف منتجات أولاً.</Empty>
      ) : (
        <div className="cat-product-pick-list">
          {products.map((product) => {
            const inCategory = product.cat_id === category.cat_id;
            const otherCategoryTitle =
              product.cat_id && !inCategory
                ? categories.find((c) => c.cat_id === product.cat_id)?.cat_title
                : null;
            const isBusy = busyId === product.prod_id;
            return (
              <div key={product.prod_id} className="cat-product-pick-row">
                <div className="cat-product-pick-info">
                  <Picture
                    src={product.prod_image_url}
                    alt={product.prod_name}
                  />
                  <div className="cat-product-pick-meta">
                    <strong>{product.prod_name}</strong>
                    <span className="cat-link-meta">
                      <bdi>{money(product.price)}</bdi>
                      {' · '}
                      {inCategory
                        ? `موجود في «${category.cat_title}»`
                        : otherCategoryTitle
                          ? `في تصنيف «${otherCategoryTitle}»`
                          : 'غير مربوط بتصنيف'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className={`button compact-sm ${inCategory ? 'danger' : 'primary'}`}
                  disabled={Boolean(busyId)}
                  onClick={() => toggleProductInCategory(product, !inCategory)}
                >
                  {isBusy ? '...' : inCategory ? 'حذف' : 'إضافة'}
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="actions">
        <button
          type="button"
          className="button secondary"
          disabled={Boolean(busyId)}
          onClick={onClose}
        >
          تم
        </button>
      </div>
    </Dialog>
  );
}

function ConfirmActionDialog({
  title,
  body,
  confirmLabel,
  confirmTone,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  confirmTone: 'danger' | 'primary';
  busy: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <Notice error={error} />
      <p className="cat-modal-copy">{body}</p>
      <div className="actions">
        <button
          type="button"
          className={`button ${confirmTone}`}
          disabled={busy}
          onClick={onConfirm}
        >
          <ButtonContent busy={busy} pending="جارٍ التنفيذ…">
            {confirmLabel}
          </ButtonContent>
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </Dialog>
  );
}

function MoveProductDialog({
  product,
  mode,
  categories,
  onClose,
  onSaved,
}: {
  product: Product;
  mode: 'move' | 'link';
  categories: Category[];
  onClose: () => void;
  onSaved: (targetCategoryTitle: string) => void;
}) {
  const choices = useMemo(() => {
    const filtered =
      mode === 'move'
        ? categories.filter((c) => c.cat_id !== product.cat_id)
        : categories;
    return [...filtered].sort((a, b) => a.display_order - b.display_order);
  }, [categories, mode, product.cat_id]);
  const [targetId, setTargetId] = useState(choices[0]?.cat_id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!choices.some((c) => c.cat_id === targetId)) {
      setTargetId(choices[0]?.cat_id ?? '');
    }
  }, [choices, targetId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetId) return;
    setBusy(true);
    setError(null);
    try {
      await api.request('/restaurant/products/' + product.prod_id, {
        method: 'PATCH',
        body: { cat_id: targetId },
      });
      const targetTitle =
        choices.find((c) => c.cat_id === targetId)?.cat_title ?? '';
      onSaved(targetTitle);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={mode === 'link' ? 'ربط المنتج بتصنيف' : 'نقل المنتج إلى تصنيف آخر'}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <Notice error={error} />
      <p className="cat-modal-copy">
        {mode === 'link' ? (
          <>
            اختر التصنيف الذي تريد ربط <strong>«{product.prod_name}»</strong>{' '}
            به. سيُفعَّل المنتج تلقائياً فور الربط ليظهر للعملاء.
          </>
        ) : (
          <>
            اختر التصنيف الجديد لنقل <strong>«{product.prod_name}»</strong> إليه
            مع الحفاظ على حالته وإضافاته.
          </>
        )}
      </p>
      {!choices.length ? (
        <AlertBanner tone="warning">
          {mode === 'move'
            ? 'لا توجد تصنيفات أخرى لنقل المنتج إليها. يمكنك إنشاء تصنيف جديد أولاً أو فك ربط المنتج.'
            : 'لا توجد تصنيفات متاحة حالياً. أضف تصنيفاً أولاً ثم اربط المنتج به.'}
        </AlertBanner>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <CategorySelect
              label="التصنيف المستهدف"
              value={targetId}
              disabled={busy}
              options={choices.map((c): CategoryOption => ({
                value: c.cat_id,
                label: c.cat_title,
                order: c.display_order,
                inactive: !c.is_active,
                count: c.product_count,
              }))}
              onChange={(next) => {
                setTargetId(next);
                setError(null);
              }}
            />
            <div className="actions">
              <button type="submit" className="button primary" disabled={busy}>
                <ButtonContent busy={busy} pending="جارٍ الحفظ…">
                  {mode === 'link' ? 'ربط وتفعيل المنتج' : 'نقل المنتج'}
                </ButtonContent>
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={onClose}
              >
                إلغاء
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </Dialog>
  );
}

const moneyPattern = '[0-9]{1,10}(\\.[0-9]{1,2})?';

export function CatalogEditor({
  kind,
  record,
  initialNotice = '',
  scrollToDangerZone = false,
  allCategories = [],
  categoriesLoaded = false,
  onClose,
  onSaved,
  onRequestDeleteCategory,
  onOpenCategoryDetails,
  onRequestUnlinkProduct,
  onRequestDeleteProduct,
  onRequestDeleteAddon,
  onRequestDeleteOffer,
}: {
  kind: CatalogKind;
  record: CatalogRecord | null;
  initialNotice?: string;
  scrollToDangerZone?: boolean;
  allCategories?: Category[];
  categoriesLoaded?: boolean;
  onClose: () => void;
  onSaved: () => void;
  onRequestDeleteCategory?: (category: Category) => void;
  onOpenCategoryDetails?: (category: Category) => void;
  onRequestUnlinkProduct?: (product: Product) => void;
  onRequestDeleteProduct?: (product: Product) => void;
  onRequestDeleteAddon?: (addon: Addon) => void;
  onRequestDeleteOffer?: (offer: Offer) => void;
}) {
  const cfg = config[kind];
  const [values, setValues] = useState<Record<string, string>>(() => {
    const seed: Record<string, string> = {};
    if (record)
      Object.entries(record).forEach(([key, val]) => {
        if (Array.isArray(val)) return;
        seed[key] = val === null ? '' : String(val);
      });
    if (kind === 'offers' && record) {
      seed.starts_at = cairoDate((record as Offer).starts_at);
      seed.expires_at = cairoDate((record as Offer).expires_at);
    }
    return seed;
  });
  const [addonScope, setAddonScope] = useState<AddonScope>(() => {
    if (kind === 'addons' && record) {
      return (record as Addon).scope ?? 'products';
    }
    return 'all';
  });
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>(
    () =>
      kind === 'addons' && record
        ? [...((record as Addon).linked_category_ids ?? [])]
        : [],
  );
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>(() =>
    kind === 'addons' && record
      ? [...((record as Addon).linked_product_ids ?? [])]
      : [],
  );
  const [addonProducts, setAddonProducts] = useState<Product[]>([]);
  const [addonProductsLoaded, setAddonProductsLoaded] = useState(false);
  const [addonProductsLoading, setAddonProductsLoading] = useState(false);
  const [addonProductsError, setAddonProductsError] = useState<unknown>(null);
  const [addonProductsRev, setAddonProductsRev] = useState(0);
  const [addonProductSearch, setAddonProductSearch] = useState('');
  const [addonProductPage, setAddonProductPage] = useState(1);
  const [active, setActive] = useState(() => {
    if (record) return record.is_active;
    if (kind === 'products') return false;
    return true;
  });
  const [file, setFile] = useState<File | null>(null);
  const initialId = record ? value(record, cfg.id) : '';
  const [savedId, setSavedId] = useState(initialId);
  const didMutate = useRef(false);
  const dangerZoneRef = useRef<HTMLDivElement>(null);
  const [uploading, setUploading] = useState(false);
  const [categories, setCategories] = useState<Category[]>(allCategories);
  const [categoriesLoading, setCategoriesLoading] = useState(
    (kind === 'products' || kind === 'addons') &&
      !categoriesLoaded &&
      allCategories.length === 0,
  );
  const loading = kind === 'products' && categoriesLoading;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState(initialNotice);

  const handleClose = () => {
    if (busy) return;
    if (didMutate.current) onSaved();
    else onClose();
  };

  useEffect(() => {
    if (categoriesLoaded || allCategories.length > 0 || kind === 'categories') {
      setCategories(allCategories);
      setCategoriesLoading(false);
    }
  }, [kind, allCategories, categoriesLoaded]);

  useEffect(() => {
    if (
      (kind !== 'products' && kind !== 'addons') ||
      categoriesLoaded ||
      allCategories.length > 0
    ) {
      return;
    }
    const controller = new AbortController();
    setCategoriesLoading(true);
    allPages<Category>('/restaurant/categories', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setCategories(rows);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCategoriesLoading(false);
      });
    return () => controller.abort();
  }, [kind, allCategories.length, categoriesLoaded]);

  useEffect(() => {
    if (kind !== 'addons' || addonScope !== 'products' || addonProductsLoaded) {
      return;
    }
    const controller = new AbortController();
    setAddonProductsLoading(true);
    setAddonProductsError(null);
    allPages<Product>('/restaurant/products', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setAddonProducts(rows);
          setAddonProductsLoaded(true);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setAddonProductsError(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAddonProductsLoading(false);
      });
    return () => controller.abort();
  }, [kind, addonScope, addonProductsLoaded, addonProductsRev]);

  useEffect(() => {
    if (!scrollToDangerZone || loading) return;
    dangerZoneRef.current?.scrollIntoView({ block: 'nearest' });
  }, [scrollToDangerZone, loading]);

  const set = (name: string, val: string) => {
    setValues((old) => ({ ...old, [name]: val }));
    if (
      kind === 'products' &&
      (name === 'prod_name' || name === 'cat_id') &&
      error instanceof ApiError &&
      error.code === 'CONFLICT'
    ) {
      setError(null);
    }
  };
  const err = (name: string) =>
    error instanceof ApiError
      ? error.fields[name]
          ?.map((reason) => translateFieldReason(name, reason))
          .join(' ')
      : undefined;

  const isProductUnlinked = kind === 'products' && !values.cat_id;
  const editingCategory =
    kind === 'categories' && record ? (record as Category) : null;
  const editingProduct =
    kind === 'products' && record ? (record as Product) : null;
  const editingAddon = kind === 'addons' && record ? (record as Addon) : null;
  const editingOffer = kind === 'offers' && record ? (record as Offer) : null;
  const addonHasTargets =
    kind !== 'addons' ||
    addonScope === 'all' ||
    (addonScope === 'categories' && selectedCategoryIds.length > 0) ||
    (addonScope === 'products' && selectedProductIds.length > 0);
  const isAddonUnlinked = kind === 'addons' && !addonHasTargets;

  const sortedCategories = useMemo(
    () =>
      [
        ...(editingCategory &&
        !categories.some((c) => c.cat_id === editingCategory.cat_id)
          ? [editingCategory]
          : []),
        ...categories,
      ].sort((a, b) => a.display_order - b.display_order),
    [categories, editingCategory],
  );

  const addonProductPagination = useMemo(() => {
    if (kind !== 'addons' || addonScope !== 'products') {
      return {
        totalMatching: 0,
        matchingIds: [] as string[],
        totalPages: 1,
        safePage: 1,
        startIndex: 0,
        endIndex: 0,
        groups: [] as Array<{
          key: string;
          title: string;
          products: Product[];
          allIds: string[];
        }>,
      };
    }
    const term = addonProductSearch.trim().toLowerCase();
    const visible = term
      ? addonProducts.filter((p) => p.prod_name.toLowerCase().includes(term))
      : addonProducts;

    const fullGroups: Array<{
      key: string;
      title: string;
      products: Product[];
      allIds: string[];
    }> = [];
    for (const cat of sortedCategories) {
      const items = visible.filter((p) => p.cat_id === cat.cat_id);
      if (items.length > 0) {
        fullGroups.push({
          key: cat.cat_id,
          title: cat.cat_title,
          products: items,
          allIds: items.map((p) => p.prod_id),
        });
      }
    }
    const uncategorized = visible.filter((p) => !p.cat_id);
    if (uncategorized.length > 0) {
      fullGroups.push({
        key: '__unlinked__',
        title: 'منتجات غير مربوطة بتصنيف',
        products: uncategorized,
        allIds: uncategorized.map((p) => p.prod_id),
      });
    }

    const orderedEntries: Array<{
      groupKey: string;
      groupTitle: string;
      allIds: string[];
      product: Product;
    }> = [];
    for (const group of fullGroups) {
      for (const product of group.products) {
        orderedEntries.push({
          groupKey: group.key,
          groupTitle: group.title,
          allIds: group.allIds,
          product,
        });
      }
    }

    const totalMatching = orderedEntries.length;
    const totalPages = Math.max(
      1,
      Math.ceil(totalMatching / ADDON_PRODUCTS_PER_PAGE),
    );
    const safePage = Math.min(Math.max(1, addonProductPage), totalPages);
    const startIndex = (safePage - 1) * ADDON_PRODUCTS_PER_PAGE;
    const pageSlice = orderedEntries.slice(
      startIndex,
      startIndex + ADDON_PRODUCTS_PER_PAGE,
    );

    const pageGroups: Array<{
      key: string;
      title: string;
      products: Product[];
      allIds: string[];
    }> = [];
    for (const entry of pageSlice) {
      const last = pageGroups.at(-1);
      if (last && last.key === entry.groupKey) {
        last.products.push(entry.product);
      } else {
        pageGroups.push({
          key: entry.groupKey,
          title: entry.groupTitle,
          products: [entry.product],
          allIds: entry.allIds,
        });
      }
    }

    return {
      totalMatching,
      matchingIds: orderedEntries.map((entry) => entry.product.prod_id),
      totalPages,
      safePage,
      startIndex,
      endIndex: startIndex + pageSlice.length,
      groups: pageGroups,
    };
  }, [
    kind,
    addonScope,
    addonProductSearch,
    addonProductPage,
    addonProducts,
    sortedCategories,
  ]);

  const handleAddonScopeChange = (nextScope: AddonScope) => {
    const hadTargets = addonHasTargets;
    setAddonScope(nextScope);
    const nextHasTargets =
      nextScope === 'all' ||
      (nextScope === 'categories' && selectedCategoryIds.length > 0) ||
      (nextScope === 'products' && selectedProductIds.length > 0);
    if (!nextHasTargets) {
      setActive(false);
    } else if (!hadTargets && nextHasTargets) {
      setActive(true);
    }
  };

  const toggleAddonCategory = (catId: string) => {
    const next = selectedCategoryIds.includes(catId)
      ? selectedCategoryIds.filter((id) => id !== catId)
      : [...selectedCategoryIds, catId];
    setSelectedCategoryIds(next);
    if (selectedCategoryIds.length === 0 && next.length > 0) setActive(true);
    else if (next.length === 0) setActive(false);
  };

  const toggleAddonProduct = (prodId: string) => {
    const next = selectedProductIds.includes(prodId)
      ? selectedProductIds.filter((id) => id !== prodId)
      : [...selectedProductIds, prodId];
    setSelectedProductIds(next);
    if (selectedProductIds.length === 0 && next.length > 0) setActive(true);
    else if (next.length === 0) setActive(false);
  };

  const todayCairo = cairoDate();
  const initialOfferStartDate =
    kind === 'offers' && record ? cairoDate((record as Offer).starts_at) : '';
  const offerStartInPast =
    kind === 'offers' &&
    Boolean(values.starts_at) &&
    values.starts_at < todayCairo &&
    (!record || values.starts_at !== initialOfferStartDate);
  const offerEndBeforeStart =
    kind === 'offers' &&
    Boolean(values.starts_at && values.expires_at) &&
    values.expires_at < values.starts_at;
  const offerExpiredActive =
    kind === 'offers' &&
    Boolean(values.expires_at) &&
    values.expires_at < todayCairo &&
    active;
  const offerOneDay =
    kind === 'offers' &&
    Boolean(values.starts_at && values.expires_at) &&
    values.starts_at === values.expires_at &&
    !offerStartInPast &&
    values.expires_at >= todayCairo;

  const input = (
    name: string,
    label: string,
    props: {
      type?: string;
      required?: boolean;
      pattern?: string;
      maxLength?: number;
      min?: number;
      max?: number;
      step?: number;
      hint?: string;
    } = {},
  ) => (
    <Field
      label={label}
      name={name}
      value={values[name] ?? ''}
      onChange={(e) => set(name, e.target.value)}
      error={err(name)}
      required
      maxLength={150}
      {...props}
    />
  );

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      const body: Record<string, unknown> = {
        [cfg.name]: values[cfg.name]?.trim(),
      };
      if (kind === 'categories') {
        body.is_active = active;
        if (savedId && values.display_order) {
          body.display_order = Number(values.display_order);
        }
      }
      if (kind === 'products') {
        const nextCatId = values.cat_id ? values.cat_id : null;
        Object.assign(body, {
          cat_id: nextCatId,
          prod_description: values.prod_description?.trim() || null,
          price: values.price,
          is_active: nextCatId ? active : false,
        });
      }
      if (kind === 'addons') {
        body.addon_price = values.addon_price;
        body.scope = addonScope;
        if (addonScope === 'categories') {
          body.category_ids = selectedCategoryIds;
        } else if (addonScope === 'products') {
          body.product_ids = selectedProductIds;
        }
        body.is_active = addonHasTargets ? active : false;
      }
      if (kind === 'offers') {
        if (offerStartInPast)
          throw new Error('بداية العرض لا يمكن أن تكون في تاريخ سابق لليوم.');
        if (offerEndBeforeStart)
          throw new Error(
            'نهاية العرض يجب أن تكون في نفس يوم البداية أو بعده.',
          );
        if (offerExpiredActive)
          throw new Error(
            'لا يمكن تفعيل عرض منتهي الصلاحية. مدّد تاريخ نهاية العرض أولاً.',
          );
        const start = cairoStartOfDayISO(values.starts_at);
        const end = cairoEndOfDayISO(values.expires_at);
        const realCents = parseMoneyCents(values.real_price);
        const initialCents = parseMoneyCents(values.initial_price);
        if (realCents === null || initialCents === null)
          throw new Error('أدخل أسعارًا صالحة بخانتين عشريتين على الأكثر.');
        if (realCents > initialCents)
          throw new Error('سعر العرض لا يتجاوز السعر الأصلي.');
        Object.assign(body, {
          offer_description: values.offer_description?.trim() || null,
          initial_price: values.initial_price,
          real_price: values.real_price,
          starts_at: start,
          expires_at: end,
          is_active: active,
        });
      }

      const response = await api.request<CatalogRecord>(
        '/restaurant/' + kind + (savedId ? '/' + savedId : ''),
        { method: savedId ? 'PATCH' : 'POST', body },
      );
      const id = value(response.data, cfg.id);
      setSavedId(id);
      didMutate.current = true;
      if (file) {
        setUploading(true);
        const data = new FormData();
        data.append('file', file);
        try {
          await api.request('/restaurant/' + kind + '/' + id + '/image', {
            method: 'PUT',
            body: data,
          });
        } catch (cause) {
          setNotice(
            'تم حفظ البيانات. لم تُرفع الصورة؛ يمكنك إعادة المحاولة دون إنشاء سجل جديد.',
          );
          throw cause;
        }
      }
      onSaved();
    } catch (cause) {
      setError(cause);
    } finally {
      setUploading(false);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={(record ? 'تعديل ' : 'إضافة ') + cfg.singular}
      onClose={handleClose}
    >
      <Notice error={error} />
      <Notice>{notice}</Notice>
      {loading ? (
        <Loading />
      ) : (
        <form onSubmit={save}>
          <fieldset disabled={busy}>
            <div className="form-grid">
              {kind === 'offers' ? (
                <div className="offer-head-row full">
                  <div className="offer-head-name">
                    {input(cfg.name, 'اسم ال' + cfg.singular)}
                  </div>
                  <div className="offer-active-field">
                    <span className="offer-active-label">حالة العرض</span>
                    <div
                      className="cat-seg offer-active-seg"
                      role="group"
                      aria-label="حالة العرض"
                    >
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActive(true)}
                      >
                        مفعّل
                      </button>
                      <button
                        type="button"
                        aria-pressed={!active}
                        onClick={() => setActive(false)}
                      >
                        غير مفعّل
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                input(cfg.name, 'اسم ال' + cfg.singular)
              )}

              {kind === 'categories' && editingCategory && (
                <div className="cat-swap-field">
                  <CustomSelect
                    label="ترتيب العرض (تبديل مع تصنيف موجود)"
                    value={
                      values.display_order ||
                      String(editingCategory.display_order)
                    }
                    disabled={busy}
                    options={sortedCategories.map((c): CustomSelectOption => ({
                      value: String(c.display_order),
                      label: c.cat_title,
                      badge: `#${c.display_order}`,
                      statusPill:
                        c.cat_id === editingCategory.cat_id
                          ? 'الحالي'
                          : undefined,
                      statusTone: 'accent',
                    }))}
                    onChange={(next) => set('display_order', next)}
                  />
                  <small className="muted">
                    اختيار موضع تصنيف آخر يقوم بتبديل ترتيبهما مباشرةً دون تكرار.
                  </small>
                </div>
              )}

              {kind === 'products' && (
                <>
                  <CategorySelect
                    label="التصنيف"
                    value={values.cat_id ?? ''}
                    disabled={busy}
                    tone={isProductUnlinked ? 'danger' : 'default'}
                    error={err('cat_id')}
                    emptyText="لا توجد تصنيفات مضافة بعد. يمكنك إضافة تصنيف من صفحة «التصنيفات»."
                    options={[
                      {
                        value: '',
                        label: 'بدون تصنيف',
                        description: 'غير مربوط · غير مفعّل للعملاء',
                        unlinked: true,
                      },
                      ...sortedCategories.map((c): CategoryOption => ({
                        value: c.cat_id,
                        label: c.cat_title,
                        order: c.display_order,
                        inactive: !c.is_active,
                        count: c.product_count,
                      })),
                    ]}
                    onChange={(next) => {
                      const prev = values.cat_id ?? '';
                      set('cat_id', next);
                      if (!next) {
                        setActive(false);
                      } else if (!prev && next) {
                        setActive(true);
                      }
                    }}
                  />
                  <TextArea
                    label="الوصف"
                    name="prod_description"
                    value={values.prod_description ?? ''}
                    onChange={(v) => set('prod_description', v)}
                  />
                  {input('price', 'السعر بالجنيه المصري', {
                    pattern: moneyPattern,
                    maxLength: 13,
                  })}
                </>
              )}

              {kind === 'addons' && (
                <>
                  {input('addon_price', 'السعر بالجنيه المصري', {
                    pattern: moneyPattern,
                    maxLength: 13,
                  })}

                  <div className="addon-scope-section full">
                    <span className="addon-scope-label">
                      نطاق ظهور الإضافة للعملاء
                    </span>
                    <div
                      className="addon-scope-grid"
                      role="group"
                      aria-label="نطاق ظهور الإضافة"
                    >
                      <button
                        type="button"
                        className="addon-scope-card"
                        aria-pressed={addonScope === 'all'}
                        onClick={() => handleAddonScopeChange('all')}
                      >
                        <span className="addon-scope-card-head">
                          <Store size={16} aria-hidden="true" />
                          كل منتجات المطعم
                        </span>
                        <span className="addon-scope-card-desc">
                          تظهر تلقائياً مع كل أصناف القائمة.
                        </span>
                      </button>

                      <button
                        type="button"
                        className="addon-scope-card"
                        aria-pressed={addonScope === 'categories'}
                        onClick={() => handleAddonScopeChange('categories')}
                      >
                        <span className="addon-scope-card-head">
                          <Layers size={16} aria-hidden="true" />
                          تصنيفات محددة
                        </span>
                        <span className="addon-scope-card-desc">
                          تورثها كل منتجات التصنيف الحالية والجديدة تلقائياً.
                        </span>
                      </button>

                      <button
                        type="button"
                        className="addon-scope-card"
                        aria-pressed={addonScope === 'products'}
                        onClick={() => handleAddonScopeChange('products')}
                      >
                        <span className="addon-scope-card-head">
                          <Package size={16} aria-hidden="true" />
                          منتجات محددة
                        </span>
                        <span className="addon-scope-card-desc">
                          تظهر فقط على المنتجات التي تختارها بنفسك.
                        </span>
                      </button>
                    </div>

                    {addonScope === 'categories' && (
                      <div className="addon-target-box">
                        <div className="addon-target-head">
                          <span className="addon-target-title">
                            اختر التصنيفات
                            <span className="addon-target-count">
                              ({selectedCategoryIds.length} من{' '}
                              {sortedCategories.length})
                            </span>
                          </span>
                          {sortedCategories.length > 0 && (
                            <button
                              type="button"
                              className="addon-target-toggle"
                              onClick={() => {
                                const allSelected =
                                  selectedCategoryIds.length ===
                                  sortedCategories.length;
                                if (allSelected) {
                                  setSelectedCategoryIds([]);
                                  setActive(false);
                                } else {
                                  setSelectedCategoryIds(
                                    sortedCategories.map((c) => c.cat_id),
                                  );
                                  setActive(true);
                                }
                              }}
                            >
                              {selectedCategoryIds.length ===
                              sortedCategories.length
                                ? 'إلغاء تحديد الكل'
                                : 'تحديد الكل'}
                            </button>
                          )}
                        </div>
                        {categoriesLoading ? (
                          <Loading />
                        ) : sortedCategories.length === 0 ? (
                          <small className="muted">
                            لا توجد تصنيفات بعد. أضف تصنيفاً من صفحة «التصنيفات»
                            أو اختر «كل منتجات المطعم».
                          </small>
                        ) : (
                          <div className="addon-cat-chips">
                            {sortedCategories.map((cat) => {
                              const checked = selectedCategoryIds.includes(
                                cat.cat_id,
                              );
                              return (
                                <button
                                  key={cat.cat_id}
                                  type="button"
                                  className="addon-cat-chip"
                                  aria-pressed={checked}
                                  onClick={() =>
                                    toggleAddonCategory(cat.cat_id)
                                  }
                                >
                                  <span className="addon-cat-chip-main">
                                    {checked && (
                                      <CheckIcon size={14} aria-hidden="true" />
                                    )}
                                    <span className="addon-cat-chip-title">
                                      {cat.cat_title}
                                    </span>
                                  </span>
                                  <span className="addon-cat-chip-meta">
                                    {countArabic(
                                      cat.product_count ?? 0,
                                      'منتج',
                                      'منتجين',
                                      'منتجات',
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {addonScope === 'products' && (
                      <div className="addon-target-box">
                        <div className="addon-target-head">
                          <span className="addon-target-title">
                            اختر المنتجات
                            <span className="addon-target-count">
                              ({selectedProductIds.length} من{' '}
                              {addonProducts.length})
                            </span>
                          </span>
                          {addonProducts.length > 0 &&
                            (() => {
                              const isSearching = Boolean(
                                addonProductSearch.trim(),
                              );
                              const targetIds = isSearching
                                ? addonProductPagination.matchingIds
                                : addonProducts.map((p) => p.prod_id);
                              if (targetIds.length === 0) return null;
                              const allTargetedSelected = targetIds.every(
                                (id) => selectedProductIds.includes(id),
                              );
                              return (
                                <button
                                  type="button"
                                  className="addon-target-toggle"
                                  onClick={() => {
                                    const next = allTargetedSelected
                                      ? isSearching
                                        ? selectedProductIds.filter(
                                            (id) => !targetIds.includes(id),
                                          )
                                        : []
                                      : [
                                          ...new Set([
                                            ...selectedProductIds,
                                            ...targetIds,
                                          ]),
                                        ];
                                    setSelectedProductIds(next);
                                    if (
                                      selectedProductIds.length === 0 &&
                                      next.length > 0
                                    ) {
                                      setActive(true);
                                    } else if (next.length === 0) {
                                      setActive(false);
                                    }
                                  }}
                                >
                                  {allTargetedSelected
                                    ? isSearching
                                      ? 'إلغاء المطابق'
                                      : 'إلغاء تحديد الكل'
                                    : isSearching
                                      ? `تحديد المطابق (${targetIds.length})`
                                      : 'تحديد الكل'}
                                </button>
                              );
                            })()}
                        </div>
                        {addonProductsLoading ? (
                          <Loading />
                        ) : addonProductsError ? (
                          <div className="addon-target-error">
                            <Notice error={addonProductsError} />
                            <button
                              type="button"
                              className="button secondary small"
                              onClick={() => setAddonProductsRev((n) => n + 1)}
                            >
                              إعادة تحميل المنتجات
                            </button>
                          </div>
                        ) : addonProducts.length === 0 ? (
                          <small className="muted">
                            لا توجد منتجات مضافة بعد. يمكنك حفظ الإضافة بنطاق
                            «كل منتجات المطعم» أو إضافة منتجات أولاً.
                          </small>
                        ) : (
                          <>
                            <div
                              className="cat-search"
                              style={{ width: '100%' }}
                            >
                              <Search
                                size={15}
                                className="cat-search-ico"
                                aria-hidden="true"
                              />
                              <input
                                type="search"
                                className="cat-search-input"
                                value={addonProductSearch}
                                placeholder="ابحث باسم المنتج…"
                                aria-label="بحث في منتجات الإضافة"
                                onChange={(e) => {
                                  setAddonProductSearch(e.target.value);
                                  setAddonProductPage(1);
                                }}
                              />
                            </div>
                            {addonProductPagination.groups.length === 0 ? (
                              <small className="muted">
                                لا توجد منتجات مطابقة للبحث.
                              </small>
                            ) : (
                              <>
                                <div className="addon-prod-groups">
                                  {addonProductPagination.groups.map(
                                    (group) => {
                                      const groupIds = group.allIds;
                                      const selectedInGroup = groupIds.filter(
                                        (id) => selectedProductIds.includes(id),
                                      ).length;
                                      const allGroupSelected =
                                        groupIds.length > 0 &&
                                        selectedInGroup === groupIds.length;
                                      const someGroupSelected =
                                        selectedInGroup > 0 &&
                                        !allGroupSelected;
                                      return (
                                        <div
                                          key={group.key}
                                          className="addon-prod-group"
                                        >
                                          <label
                                            className="addon-prod-group-head"
                                            data-checked={
                                              allGroupSelected || undefined
                                            }
                                            data-indeterminate={
                                              someGroupSelected || undefined
                                            }
                                          >
                                            <input
                                              type="checkbox"
                                              className="addon-check-input"
                                              checked={allGroupSelected}
                                              aria-label={
                                                addonProductSearch.trim()
                                                  ? `تحديد المطابق في ${group.title}`
                                                  : `تحديد تصنيف ${group.title}`
                                              }
                                              ref={(el) => {
                                                if (el) {
                                                  el.indeterminate =
                                                    someGroupSelected;
                                                }
                                              }}
                                              onChange={() => {
                                                const next = allGroupSelected
                                                  ? selectedProductIds.filter(
                                                      (id) =>
                                                        !groupIds.includes(id),
                                                    )
                                                  : [
                                                      ...new Set([
                                                        ...selectedProductIds,
                                                        ...groupIds,
                                                      ]),
                                                    ];
                                                setSelectedProductIds(next);
                                                if (
                                                  selectedProductIds.length ===
                                                    0 &&
                                                  next.length > 0
                                                ) {
                                                  setActive(true);
                                                } else if (next.length === 0) {
                                                  setActive(false);
                                                }
                                              }}
                                            />
                                            <span className="addon-prod-group-title">
                                              <span>{group.title}</span>
                                              <span
                                                className="addon-prod-group-count"
                                                data-active={
                                                  selectedInGroup > 0 ||
                                                  undefined
                                                }
                                              >
                                                <bdi>
                                                  {selectedInGroup > 0
                                                    ? `${selectedInGroup} / ${groupIds.length}`
                                                    : groupIds.length}
                                                </bdi>
                                              </span>
                                            </span>
                                            <span
                                              className="addon-check-box"
                                              aria-hidden="true"
                                            >
                                              {allGroupSelected ? (
                                                <CheckIcon
                                                  size={13}
                                                  strokeWidth={2.8}
                                                />
                                              ) : someGroupSelected ? (
                                                <Minus
                                                  size={13}
                                                  strokeWidth={2.8}
                                                />
                                              ) : null}
                                            </span>
                                          </label>
                                          <div className="addon-prod-group-list">
                                            {group.products.map((prod) => {
                                              const checked =
                                                selectedProductIds.includes(
                                                  prod.prod_id,
                                                );
                                              return (
                                                <label
                                                  key={prod.prod_id}
                                                  className="addon-prod-group-row"
                                                  data-checked={
                                                    checked || undefined
                                                  }
                                                >
                                                  <input
                                                    type="checkbox"
                                                    className="addon-check-input"
                                                    aria-label={prod.prod_name}
                                                    checked={checked}
                                                    onChange={() =>
                                                      toggleAddonProduct(
                                                        prod.prod_id,
                                                      )
                                                    }
                                                  />
                                                  <span className="addon-prod-row-main">
                                                    <span
                                                      className="addon-check-box"
                                                      aria-hidden="true"
                                                    >
                                                      {checked && (
                                                        <CheckIcon
                                                          size={13}
                                                          strokeWidth={2.8}
                                                        />
                                                      )}
                                                    </span>
                                                    <span className="addon-prod-row-name">
                                                      {prod.prod_name}
                                                    </span>
                                                  </span>
                                                  <bdi className="addon-prod-row-price">
                                                    {money(prod.price)}
                                                  </bdi>
                                                </label>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      );
                                    },
                                  )}
                                </div>
                                <div
                                  className="addon-prod-pager"
                                  role="navigation"
                                  aria-label="ترقيم صفحات المنتجات"
                                >
                                  <span className="addon-prod-pager-info">
                                    عرض{' '}
                                    <bdi>
                                      {addonProductPagination.startIndex + 1}–
                                      {addonProductPagination.endIndex}
                                    </bdi>{' '}
                                    من{' '}
                                    <bdi>
                                      {addonProductPagination.totalMatching}
                                    </bdi>{' '}
                                    · الصفحة{' '}
                                    <bdi>{addonProductPagination.safePage}</bdi>{' '}
                                    من{' '}
                                    <bdi>
                                      {addonProductPagination.totalPages}
                                    </bdi>
                                  </span>
                                  <div className="addon-prod-pager-controls">
                                    <button
                                      type="button"
                                      className="addon-prod-page-btn"
                                      aria-label="الصفحة السابقة للمنتجات"
                                      disabled={
                                        addonProductPagination.safePage <= 1
                                      }
                                      onClick={() =>
                                        setAddonProductPage(
                                          addonProductPagination.safePage - 1,
                                        )
                                      }
                                    >
                                      <ArrowRight
                                        size={15}
                                        aria-hidden="true"
                                      />
                                    </button>
                                    {visiblePageNumbers(
                                      addonProductPagination.safePage,
                                      addonProductPagination.totalPages,
                                    ).map((entry, idx) =>
                                      entry === 'ellipsis' ? (
                                        <span
                                          key={`e-${idx}`}
                                          className="addon-prod-page-ellipsis"
                                          aria-hidden="true"
                                        >
                                          …
                                        </span>
                                      ) : (
                                        <button
                                          key={entry}
                                          type="button"
                                          className="addon-prod-page-btn"
                                          aria-label={`صفحة المنتجات ${entry}`}
                                          aria-current={
                                            entry ===
                                            addonProductPagination.safePage
                                              ? 'page'
                                              : undefined
                                          }
                                          onClick={() =>
                                            setAddonProductPage(entry)
                                          }
                                        >
                                          <bdi>{entry}</bdi>
                                        </button>
                                      ),
                                    )}
                                    <button
                                      type="button"
                                      className="addon-prod-page-btn"
                                      aria-label="الصفحة التالية للمنتجات"
                                      disabled={
                                        addonProductPagination.safePage >=
                                        addonProductPagination.totalPages
                                      }
                                      onClick={() =>
                                        setAddonProductPage(
                                          addonProductPagination.safePage + 1,
                                        )
                                      }
                                    >
                                      <ArrowLeft size={15} aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              {kind === 'offers' && (
                <>
                  <TextArea
                    label="الوصف"
                    name="offer_description"
                    value={values.offer_description ?? ''}
                    onChange={(v) => set('offer_description', v)}
                  />
                  {input('initial_price', 'السعر الأصلي (ج.م)', {
                    pattern: moneyPattern,
                    maxLength: 13,
                  })}
                  {input('real_price', 'سعر العرض (ج.م)', {
                    pattern: moneyPattern,
                    maxLength: 13,
                  })}
                  {input('starts_at', 'بداية العرض', {
                    type: 'date',
                  })}
                  {input('expires_at', 'نهاية العرض', {
                    type: 'date',
                  })}
                  {offerStartInPast && (
                    <div className="full">
                      <AlertBanner tone="warning">
                        بداية العرض لا يمكن أن تكون في تاريخ سابق لليوم.
                      </AlertBanner>
                    </div>
                  )}
                  {offerEndBeforeStart && (
                    <div className="full">
                      <AlertBanner tone="warning">
                        نهاية العرض يجب أن تكون في نفس يوم البداية أو بعده.
                      </AlertBanner>
                    </div>
                  )}
                  {offerExpiredActive && (
                    <div className="full">
                      <AlertBanner tone="warning">
                        تاريخ نهاية العرض قد انتهى بالفعل؛ لا يمكن تفعيل عرض
                        منتهٍ قبل تمديد تاريخ نهايته.
                      </AlertBanner>
                    </div>
                  )}
                  {offerOneDay && (
                    <div className="full">
                      <AlertBanner tone="info">
                        عرض لمدة يوم واحد — ينتهي تلقائياً بنهاية هذا اليوم
                        بتوقيت القاهرة.
                      </AlertBanner>
                    </div>
                  )}
                </>
              )}

              {kind !== 'offers' && (
                <div className="full">
                  <Check
                    label={kind === 'products' ? 'متاح للطلب' : 'مفعّل'}
                    checked={
                      isProductUnlinked || isAddonUnlinked ? false : active
                    }
                    disabled={isProductUnlinked || isAddonUnlinked}
                    onChange={(e) => setActive(e.target.checked)}
                  />
                </div>
              )}

              {isProductUnlinked && (
                <div className="full">
                  <AlertBanner tone="warning">
                    المنتج غير مربوط بتصنيف، لذلك يظل غير مفعّل تلقائياً ولا يظهر
                    للعملاء حتى يتم ربطه بتصنيف (وعند الربط يتفعّل تلقائياً).
                  </AlertBanner>
                </div>
              )}

              {isAddonUnlinked && (
                <div className="full">
                  <AlertBanner tone="warning">
                    {addonScope === 'categories'
                      ? 'اختر تصنيفاً واحداً على الأقل لتفعيل الإضافة تلقائياً، وإلا ستُحفظ غير مفعّلة.'
                      : 'اختر منتجاً واحداً على الأقل لتفعيل الإضافة تلقائياً، وإلا ستُحفظ غير مفعّلة.'}
                  </AlertBanner>
                </div>
              )}

              {(kind === 'products' || kind === 'offers') && (
                <ImagePicker
                  uploading={uploading}
                  src={
                    kind === 'products'
                      ? (editingProduct?.prod_image_url ?? null)
                      : record
                        ? value(record, 'offer_image_url')
                        : null
                  }
                  file={file}
                  onFile={setFile}
                />
              )}
            </div>

            <FieldErrors error={error} />

            <div className="actions">
              <button className="button primary" disabled={busy}>
                <ButtonContent busy={busy} pending="جارٍ الحفظ…">
                  {'حفظ ال' + cfg.singular}
                </ButtonContent>
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={handleClose}
                disabled={busy}
              >
                إلغاء
              </button>
            </div>

            {editingCategory && onRequestDeleteCategory && (
              <div className="cat-danger-zone">
                <div className="cat-danger-head">
                  <h3>مسح التصنيف</h3>
                  <div className="cat-danger-actions">
                    {(editingCategory.product_count ?? 0) > 0 &&
                      onOpenCategoryDetails && (
                        <button
                          type="button"
                          className="button compact-sm secondary"
                          onClick={() => onOpenCategoryDetails(editingCategory)}
                        >
                          <FolderOpen size={15} />
                          عرض منتجات التصنيف
                        </button>
                      )}
                    <button
                      type="button"
                      className="button compact-sm danger"
                      disabled={(editingCategory.product_count ?? 0) > 0}
                      onClick={() => onRequestDeleteCategory(editingCategory)}
                    >
                      <Trash2 size={15} />
                      مسح التصنيف
                    </button>
                  </div>
                </div>
                {(editingCategory.product_count ?? 0) > 0 ? (
                  <AlertBanner tone="warning">
                    لا يمكن مسح التصنيف لأنه يحتوي على{' '}
                    {countArabic(
                      editingCategory.product_count ?? 0,
                      'منتج',
                      'منتجين',
                      'منتجات',
                    )}
                    . افتح صفحة تفاصيل التصنيف لنقل المنتجات أو فك ربطها أولاً.
                  </AlertBanner>
                ) : (
                  <AlertBanner tone="success">
                    التصنيف فارغ ويمكن مسحه نهائياً الآن.
                  </AlertBanner>
                )}
              </div>
            )}

            {editingProduct && onRequestDeleteProduct && (
              <div className="cat-danger-zone" ref={dangerZoneRef}>
                <div className="cat-danger-head">
                  <h3>فك الربط والمسح النهائي</h3>
                  <div className="cat-danger-actions">
                    {editingProduct.cat_id && onRequestUnlinkProduct && (
                      <button
                        type="button"
                        className="button compact-sm secondary"
                        onClick={() => onRequestUnlinkProduct(editingProduct)}
                      >
                        <Unlink size={15} />
                        فك الربط من التصنيف
                      </button>
                    )}
                    <button
                      type="button"
                      className="button compact-sm danger"
                      disabled={Boolean(editingProduct.cat_id)}
                      onClick={() => onRequestDeleteProduct(editingProduct)}
                    >
                      <Trash2 size={15} />
                      مسح المنتج نهائياً
                    </button>
                  </div>
                </div>
                {editingProduct.cat_id ? (
                  <AlertBanner tone="warning">
                    لا يمكن مسح منتج مربوط بتصنيف. فك ربطه أولاً (ليتحول لقائمة
                    غير المربوطة / غير المفعّلة) ثم امسحه نهائياً.
                  </AlertBanner>
                ) : (
                  <AlertBanner tone="success">
                    المنتج غير مربوط حالياً ويمكن مسحه نهائياً مع الحفاظ على سجل
                    الطلبات السابقة.
                  </AlertBanner>
                )}
              </div>
            )}

            {editingAddon && onRequestDeleteAddon && (
              <div className="cat-danger-zone">
                <div className="cat-danger-head">
                  <h3>مسح الإضافة</h3>
                  <div className="cat-danger-actions">
                    <button
                      type="button"
                      className="button compact-sm danger"
                      onClick={() => onRequestDeleteAddon(editingAddon)}
                    >
                      <Trash2 size={15} />
                      مسح الإضافة نهائياً
                    </button>
                  </div>
                </div>
                <AlertBanner tone="info">
                  يمكن مسح الإضافة مباشرةً في أي وقت مع إزالتها من القائمة
                  الحالية والحفاظ الكامل على سجل الطلبات السابقة.
                </AlertBanner>
              </div>
            )}

            {editingOffer && onRequestDeleteOffer && (
              <div className="cat-danger-zone">
                <div className="cat-danger-head">
                  <h3>مسح العرض</h3>
                  <div className="cat-danger-actions">
                    <button
                      type="button"
                      className="button compact-sm danger"
                      onClick={() => onRequestDeleteOffer(editingOffer)}
                    >
                      <Trash2 size={15} />
                      مسح العرض نهائياً
                    </button>
                  </div>
                </div>
                <AlertBanner tone="info">
                  يمكن مسح العرض نهائياً في أي وقت مع إزالته من العروض الحالية
                  والحفاظ الكامل على سجل الطلبات السابقة.
                </AlertBanner>
              </div>
            )}
          </fieldset>
        </form>
      )}
    </Dialog>
  );
}

function AddonLinks({
  product,
  categories,
  onClose,
}: {
  product: Product;
  categories: Category[];
  onClose: () => void;
}) {
  const [addons, setAddons] = useState<Addon[]>([]);
  const [links, setLinks] = useState<ProductAddon[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      allPages<Addon>('/restaurant/addons', controller.signal),
      api.request<ProductAddon[]>(
        '/restaurant/products/' + product.prod_id + '/addons',
        { signal: controller.signal },
      ),
    ])
      .then(([rows, response]) => {
        if (!controller.signal.aborted) {
          setAddons(rows);
          setLinks(response.data);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [product.prod_id]);

  async function toggle(addon: Addon, active: boolean) {
    if (busy) return;
    const prevLinks = links;
    setLinks((current) => {
      const exists = current.some((l) => l.addon_id === addon.addon_id);
      if (exists) {
        return current.map((l) =>
          l.addon_id === addon.addon_id ? { ...l, is_active: active } : l,
        );
      }
      return [
        ...current,
        {
          addon_id: addon.addon_id,
          is_active: active,
          addon,
        },
      ];
    });
    setBusy(true);
    setError(null);
    try {
      const response = await api.request<ProductAddon>(
        '/restaurant/products/' + product.prod_id + '/addons/' + addon.addon_id,
        { method: 'PUT', body: { is_active: active } },
      );
      setLinks((current) => {
        const exists = current.some((l) => l.addon_id === addon.addon_id);
        return exists
          ? current.map((l) =>
              l.addon_id === addon.addon_id ? response.data : l,
            )
          : [...current, response.data];
      });
      setAddons((current) =>
        current.map((a) =>
          a.addon_id === addon.addon_id
            ? { ...a, is_active: response.data.addon.is_active }
            : a,
        ),
      );
    } catch (cause) {
      setLinks(prevLinks);
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const productCategoryTitle = product.cat_id
    ? categories.find((c) => c.cat_id === product.cat_id)?.cat_title
    : null;
  const inheritedAddons = addons.filter((a) => {
    const scope = a.scope ?? 'products';
    if (!a.is_active) return false;
    if (scope === 'all') return Boolean(product.cat_id);
    if (scope === 'categories' && product.cat_id) {
      return (a.linked_category_ids ?? []).includes(product.cat_id);
    }
    return false;
  });
  const productScopedAddons = addons.filter(
    (a) => (a.scope ?? 'products') === 'products',
  );

  return (
    <Dialog
      title={'إضافات ' + product.prod_name}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <Notice error={error} />
      {loading ? (
        <Loading />
      ) : error && !addons.length ? null : !addons.length ? (
        <Empty>أضف إضافات من صفحة «الإضافات» أولًا.</Empty>
      ) : (
        <>
          {inheritedAddons.length > 0 && (
            <div className="addon-inherited-box">
              <div className="addon-inherited-head">
                إضافات مُطبَّقة تلقائياً على هذا المنتج
              </div>
              <div className="addon-inherited-list">
                {inheritedAddons.map((addon) => (
                  <div key={addon.addon_id} className="addon-inherited-row">
                    <span className="addon-inherited-name">
                      <span>{addon.addon_name}</span>
                      <span
                        className={`addon-scope-tag ${(addon.scope ?? 'products') === 'all' ? 'is-all' : 'is-categories'}`}
                        style={{ marginTop: 0 }}
                      >
                        {(addon.scope ?? 'products') === 'all'
                          ? 'كل المطعم'
                          : productCategoryTitle
                            ? `تصنيف «${productCategoryTitle}»`
                            : 'حسب التصنيف'}
                      </span>
                    </span>
                    <bdi>{money(addon.addon_price)}</bdi>
                  </div>
                ))}
              </div>
            </div>
          )}

          {productScopedAddons.length > 0 ? (
            <>
              <h4 className="addon-links-section-title">
                إضافات مخصصة لمنتجات محددة
              </h4>
              <div className="link-list">
                {productScopedAddons.map((addon) => (
                  <div key={addon.addon_id}>
                    <Check
                      label={
                        addon.addon_name + (!addon.is_active ? ' (متوقفة)' : '')
                      }
                      checked={links.some(
                        (link) =>
                          link.addon_id === addon.addon_id && link.is_active,
                      )}
                      disabled={busy}
                      onChange={(e) => toggle(addon, e.target.checked)}
                    />
                    <bdi>{money(addon.addon_price)}</bdi>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <AlertBanner tone="info">
              كل الإضافات الحالية تُدار تلقائياً على مستوى المطعم أو التصنيفات.
              لتخصيص إضافة لمنتج محدد فقط، اختر نطاق «منتجات محددة» من صفحة
              «الإضافات».
            </AlertBanner>
          )}
        </>
      )}
      <div className="actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          تم
        </button>
      </div>
    </Dialog>
  );
}
