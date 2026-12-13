import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import './custom-select.css';

export interface CustomSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  icon?: ReactNode;
  dotColor?: string;
  statusPill?: string;
  statusTone?: 'warning' | 'accent' | 'muted';
  meta?: string;
  tone?: 'default' | 'warning' | 'danger' | 'muted';
  sectionBefore?: string;
  disabled?: boolean;
}

interface MenuPlacement {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  flip: boolean;
  portalTheme: string | null;
}

function findFirstEnabledIndex(list: CustomSelectOption[]): number {
  const idx = list.findIndex((opt) => !opt.disabled);
  return idx >= 0 ? idx : 0;
}

function findLastEnabledIndex(list: CustomSelectOption[]): number {
  for (let i = list.length - 1; i >= 0; i--) {
    if (!list[i]!.disabled) return i;
  }
  return Math.max(0, list.length - 1);
}

function findNextEnabledIndex(
  list: CustomSelectOption[],
  from: number,
  step: number,
): number {
  const n = list.length;
  if (n === 0) return 0;
  if (Math.abs(step) === 1) {
    let candidate = from + step;
    for (let attempts = 0; attempts < n; attempts++) {
      const idx = ((candidate % n) + n) % n;
      if (!list[idx]!.disabled) return idx;
      candidate += step;
    }
    return from;
  }
  const candidate = Math.max(0, Math.min(n - 1, from + step));
  const dir = step > 0 ? 1 : -1;
  for (let i = candidate; i >= 0 && i < n; i += dir) {
    if (!list[i]!.disabled) return i;
  }
  return from;
}

export function CustomSelect({
  label,
  hideLabel = false,
  ariaLabel,
  ariaDescribedBy,
  standalone = false,
  value,
  options,
  placeholder = 'اختر…',
  emptyText = 'لا توجد خيارات متاحة حاليًا.',
  inlineEmptyHint,
  disabled = false,
  error,
  hint,
  size = 'md',
  tone = 'default',
  menuMinWidth,
  menuGridColumns,
  searchable = 'auto',
  leadingIcon,
  className = '',
  onChange,
}: {
  label?: string;
  hideLabel?: boolean;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  standalone?: boolean;
  value: string;
  options: CustomSelectOption[];
  placeholder?: string;
  emptyText?: string;
  inlineEmptyHint?: string;
  disabled?: boolean;
  error?: string;
  hint?: string;
  size?: 'md' | 'sm' | 'xs';
  tone?: 'default' | 'danger';
  menuMinWidth?: number;
  menuGridColumns?: number;
  searchable?: boolean | 'auto';
  leadingIcon?: ReactNode;
  className?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const listboxId = `${id}-listbox`;
  const hintId = `${id}-hint`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollOriginRef = useRef<'keyboard' | 'pointer'>('keyboard');

  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const showSearch =
    searchable === true ||
    (searchable === 'auto' && !menuGridColumns && options.length >= 6);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const term = queryText.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(term) ||
        (opt.description?.toLowerCase().includes(term) ?? false) ||
        (opt.badge?.toLowerCase().includes(term) ?? false) ||
        (opt.meta?.toLowerCase().includes(term) ?? false),
    );
  }, [options, queryText]);

  const computePlacement = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const dialog = trigger.closest('dialog');
    const target: HTMLElement = dialog ?? document.body;
    setPortalTarget(target);

    let offsetX = 0;
    let offsetY = 0;
    if (dialog && getComputedStyle(dialog).transform !== 'none') {
      const dialogRect = dialog.getBoundingClientRect();
      offsetX = dialogRect.left;
      offsetY = dialogRect.top;
    }

    const portalTheme =
      trigger.closest('[data-portal]')?.getAttribute('data-portal') ?? null;

    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    if (
      rect.bottom < 0 ||
      rect.top > viewportH ||
      rect.right < 0 ||
      rect.left > viewportW
    ) {
      setOpen(false);
      setQueryText('');
      return;
    }
    const margin = 10;
    const gap = 6;
    const fallbackMin =
      menuMinWidth ?? (size === 'xs' ? 148 : size === 'sm' ? 210 : 260);
    const desiredWidth = Math.min(
      Math.max(rect.width, fallbackMin),
      viewportW - margin * 2,
    );

    let left = rect.right - desiredWidth;
    if (left < margin) left = margin;
    if (left + desiredWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - desiredWidth);
    }

    const spaceBelow = viewportH - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const flip = spaceBelow < 210 && spaceAbove > spaceBelow;
    const availableHeight = flip ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(
      84,
      Math.min(310, Math.floor(Math.max(0, availableHeight))),
    );
    const top = flip ? rect.top - gap - offsetY : rect.bottom + gap - offsetY;

    setPlacement({
      top,
      left: left - offsetX,
      width: desiredWidth,
      maxHeight,
      flip,
      portalTheme,
    });
  }, [menuMinWidth, size]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setQueryText('');
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    const selectedIdx = options.findIndex(
      (opt) => opt.value === value && !opt.disabled,
    );
    scrollOriginRef.current = 'keyboard';
    setActiveIndex(
      selectedIdx >= 0 ? selectedIdx : findFirstEnabledIndex(options),
    );
    setQueryText('');
    setOpen(true);
  }, [disabled, options, value]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setQueryText('');
    }
  }, [disabled, open]);

  useLayoutEffect(() => {
    if (!open) return;
    computePlacement();
  }, [open, computePlacement, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const dialog = triggerRef.current?.closest('dialog');
    const onReflow = (event?: Event) => {
      if (
        event?.type === 'scroll' &&
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      computePlacement();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu(false);
      // Clicking a parent <dialog> backdrop while a dropdown is open should close
      // only the dropdown on the first click, not dismiss the modal underneath.
      if (target instanceof HTMLDialogElement) {
        const swallowDialogClick = (clickEvent: MouseEvent) => {
          if (clickEvent.target === target) {
            clickEvent.stopPropagation();
            clickEvent.preventDefault();
          }
          document.removeEventListener('click', swallowDialogClick, true);
        };
        document.addEventListener('click', swallowDialogClick, true);
        window.setTimeout(
          () => document.removeEventListener('click', swallowDialogClick, true),
          400,
        );
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    dialog?.addEventListener('animationend', onReflow);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
      dialog?.removeEventListener('animationend', onReflow);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, computePlacement, closeMenu]);

  useEffect(() => {
    if (!open || !showSearch) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(pointer: coarse)').matches
    ) {
      return;
    }
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    if (activeIndex >= filtered.length || filtered[activeIndex]?.disabled) {
      setActiveIndex(findFirstEnabledIndex(filtered));
    }
  }, [open, filtered, activeIndex]);

  const hasPlacement = Boolean(placement);
  useEffect(() => {
    if (!open || !hasPlacement || scrollOriginRef.current !== 'keyboard') {
      return;
    }
    const list = listRef.current;
    const activeEl = list?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    if (!list || !activeEl) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      list.scrollTop -= listRect.top - itemRect.top + 4;
    } else if (itemRect.bottom > listRect.bottom) {
      list.scrollTop += itemRect.bottom - listRect.bottom + 4;
    }
  }, [open, activeIndex, hasPlacement]);

  const selectOption = (opt: CustomSelectOption) => {
    if (disabled || opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    if (!open) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === ' '
      ) {
        event.preventDefault();
        openMenu();
      }
      return;
    }

    const isSearchInput = event.target === searchRef.current;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        scrollOriginRef.current = 'keyboard';
        const step = menuGridColumns
          ? activeIndex === 0 && filtered[0]?.value === ''
            ? 1
            : menuGridColumns
          : 1;
        setActiveIndex((i) => findNextEnabledIndex(filtered, i, step));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        scrollOriginRef.current = 'keyboard';
        const step = menuGridColumns ? -menuGridColumns : -1;
        setActiveIndex((i) => findNextEnabledIndex(filtered, i, step));
      }
    } else if (menuGridColumns && !isSearchInput && event.key === 'ArrowLeft') {
      event.preventDefault();
      if (filtered.length > 0) {
        scrollOriginRef.current = 'keyboard';
        setActiveIndex((i) => findNextEnabledIndex(filtered, i, 1));
      }
    } else if (
      menuGridColumns &&
      !isSearchInput &&
      event.key === 'ArrowRight'
    ) {
      event.preventDefault();
      if (filtered.length > 0) {
        scrollOriginRef.current = 'keyboard';
        setActiveIndex((i) => findNextEnabledIndex(filtered, i, -1));
      }
    } else if (event.key === 'Home' && !isSearchInput) {
      event.preventDefault();
      scrollOriginRef.current = 'keyboard';
      setActiveIndex(findFirstEnabledIndex(filtered));
    } else if (event.key === 'End' && !isSearchInput) {
      event.preventDefault();
      scrollOriginRef.current = 'keyboard';
      setActiveIndex(findLastEnabledIndex(filtered));
    } else if (event.key === 'Enter' || (event.key === ' ' && !isSearchInput)) {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectOption(target);
    } else if (event.key === 'Tab') {
      closeMenu(false);
    }
  };

  const describedBy =
    [ariaDescribedBy, error || hint ? hintId : undefined]
      .filter(Boolean)
      .join(' ') || undefined;

  const isDangerTrigger = tone === 'danger' || selected?.tone === 'danger';
  const isMutedTrigger =
    !isDangerTrigger &&
    (!selected || selected.tone === 'warning' || selected.tone === 'muted');
  const activeOptionId =
    open && filtered[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const control = (
    <>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        role="combobox"
        data-value={value}
        data-tone={isDangerTrigger ? 'danger' : undefined}
        className={`cs-trigger is-${size}${open ? ' is-open' : ''}${isMutedTrigger ? ' is-muted' : ''}${selected?.tone === 'warning' ? ' is-warning' : ''}${isDangerTrigger ? ' is-danger' : ''}`}
        aria-label={!label ? ariaLabel : undefined}
        aria-labelledby={label ? labelId : undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={!showSearch ? activeOptionId : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="cs-value">
          {selected?.icon ? (
            <span
              className={`cs-leading${selected.tone === 'warning' ? ' is-warning' : ''}${isDangerTrigger ? ' is-danger' : ''}`}
              aria-hidden="true"
            >
              {selected.icon}
            </span>
          ) : selected?.badge ? (
            <span className="cs-badge is-selected" aria-hidden="true">
              {selected.badge}
            </span>
          ) : selected?.dotColor ? (
            <span
              className="cs-dot"
              style={{ backgroundColor: selected.dotColor }}
              aria-hidden="true"
            />
          ) : leadingIcon ? (
            <span className="cs-leading" aria-hidden="true">
              {leadingIcon}
            </span>
          ) : null}
          <span className="cs-text">
            {selected ? selected.label : placeholder}
          </span>
          {selected?.statusPill && (
            <span className={`cs-pill is-${selected.statusTone ?? 'warning'}`}>
              {selected.statusPill}
            </span>
          )}
        </span>
        <ChevronDown
          size={size === 'xs' ? 14 : 16}
          className={`cs-chevron${open ? ' is-open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open &&
        placement &&
        portalTarget &&
        createPortal(
          <div
            ref={menuRef}
            data-portal={placement.portalTheme ?? undefined}
            className={`cs-menu${placement.flip ? ' is-flipped' : ''}${menuGridColumns ? ' is-grid' : ''}`}
            style={{
              top: placement.top,
              left: placement.left,
              width: placement.width,
            }}
          >
            {showSearch && (
              <div className="cs-search">
                <Search size={14} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="text"
                  value={queryText}
                  placeholder="بحث…"
                  aria-label="بحث في الخيارات"
                  aria-controls={listboxId}
                  aria-activedescendant={activeOptionId}
                  onChange={(event) => {
                    scrollOriginRef.current = 'keyboard';
                    setQueryText(event.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={handleKeyDown}
                />
              </div>
            )}

            <div
              ref={listRef}
              id={listboxId}
              role="listbox"
              aria-label={!label ? ariaLabel : undefined}
              aria-labelledby={label ? labelId : undefined}
              className={`cs-list${menuGridColumns ? ' is-grid' : ''}`}
              style={{
                maxHeight: Math.max(
                  64,
                  placement.maxHeight - (showSearch ? 50 : 12),
                ),
                gridTemplateColumns: menuGridColumns
                  ? `repeat(${menuGridColumns}, minmax(0, 1fr))`
                  : undefined,
              }}
            >
              {filtered.length === 0 ? (
                <div className="cs-empty">
                  {queryText.trim() ? 'لا توجد نتائج مطابقة.' : emptyText}
                </div>
              ) : (
                filtered.map((opt, index) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = index === activeIndex;
                  const isFullRow = Boolean(
                    menuGridColumns && opt.value === '',
                  );
                  return (
                    <div
                      key={opt.value || '__empty__'}
                      className={
                        menuGridColumns
                          ? isFullRow
                            ? 'cs-grid-full'
                            : 'cs-grid-cell'
                          : undefined
                      }
                    >
                      {opt.sectionBefore && !queryText.trim() && (
                        <div className="cs-section" role="presentation">
                          <span>{opt.sectionBefore}</span>
                        </div>
                      )}
                      <button
                        id={`${listboxId}-opt-${index}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={disabled || opt.disabled}
                        data-value={opt.value}
                        data-option-index={index}
                        data-highlighted={isHighlighted || undefined}
                        className={`cs-option${isSelected ? ' is-selected' : ''}${opt.tone === 'warning' ? ' is-warning' : ''}${opt.tone === 'danger' ? ' is-danger' : ''}${menuGridColumns && !isFullRow ? ' is-compact-cell' : ''}`}
                        onMouseEnter={() => {
                          if (!opt.disabled) {
                            scrollOriginRef.current = 'pointer';
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => selectOption(opt)}
                      >
                        <span className="cs-option-main">
                          {opt.icon ? (
                            <span
                              className={`cs-option-icon${opt.tone === 'warning' ? ' is-warning' : ''}${opt.tone === 'danger' ? ' is-danger' : ''}`}
                              aria-hidden="true"
                            >
                              {opt.icon}
                            </span>
                          ) : opt.badge ? (
                            <span
                              className={`cs-badge${isSelected ? ' is-selected' : ''}`}
                              aria-hidden="true"
                            >
                              {opt.badge}
                            </span>
                          ) : opt.dotColor ? (
                            <span
                              className="cs-dot"
                              style={{ backgroundColor: opt.dotColor }}
                              aria-hidden="true"
                            />
                          ) : null}
                          <span className="cs-option-copy">
                            <span className="cs-option-title">{opt.label}</span>
                            {opt.description && (
                              <span className="cs-option-desc">
                                {opt.description}
                              </span>
                            )}
                          </span>
                        </span>

                        {(!menuGridColumns || isFullRow) && (
                          <span className="cs-option-meta">
                            {opt.statusPill && (
                              <span
                                className={`cs-pill is-${opt.statusTone ?? 'warning'}`}
                              >
                                {opt.statusPill}
                              </span>
                            )}
                            {opt.meta && (
                              <span className="cs-meta">
                                <bdi>{opt.meta}</bdi>
                              </span>
                            )}
                            <span className="cs-check" aria-hidden="true">
                              {isSelected && (
                                <Check size={15} strokeWidth={2.4} />
                              )}
                            </span>
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
              {inlineEmptyHint && !queryText.trim() && (
                <div className="cs-empty is-inline">{inlineEmptyHint}</div>
              )}
            </div>
          </div>,
          portalTarget,
        )}
    </>
  );

  if (standalone) {
    return (
      <div className={`cs-inline${className ? ` ${className}` : ''}`}>
        {control}
      </div>
    );
  }

  return (
    <div
      className={`field cs-field is-${size}${className ? ` ${className}` : ''}`}
    >
      {label && (
        <label
          id={labelId}
          htmlFor={id}
          className={hideLabel ? 'sr-only' : 'field-label'}
        >
          {label}
        </label>
      )}
      {control}
      {(error || hint) && (
        <small id={hintId} className={error ? 'field-error' : ''}>
          {error || hint}
        </small>
      )}
    </div>
  );
}
