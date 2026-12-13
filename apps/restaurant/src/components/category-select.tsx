import { Layers, Unlink } from 'lucide-react';
import {
  CustomSelect,
  type CustomSelectOption,
} from '@akeela/portal/custom-select';

export interface CategoryOption {
  value: string;
  label: string;
  description?: string;
  order?: number;
  inactive?: boolean;
  count?: number;
  unlinked?: boolean;
}

function formatShortCount(count: number): string {
  if (count === 0) return 'فارغ';
  if (count === 1) return 'منتج واحد';
  if (count === 2) return 'منتجان';
  if (count <= 10) return `${count} منتجات`;
  return `${count} منتج`;
}

export function CategorySelect({
  label,
  hideLabel = false,
  value,
  options,
  placeholder = 'اختر تصنيفًا',
  emptyText = 'لا توجد تصنيفات متاحة حاليًا.',
  disabled = false,
  error,
  hint,
  compact = false,
  tone = 'default',
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  value: string;
  options: CategoryOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  error?: string;
  hint?: string;
  compact?: boolean;
  tone?: 'default' | 'danger';
  onChange: (value: string) => void;
}) {
  const hasLeadingUnlinked =
    options.length > 0 && Boolean(options[0]?.unlinked);
  const onlyUnlinked = hasLeadingUnlinked && options.length === 1;

  const mapped: CustomSelectOption[] = options.map((opt, index) => ({
    value: opt.value,
    label: opt.label,
    description: opt.description,
    badge:
      !opt.unlinked && opt.order !== undefined ? `#${opt.order}` : undefined,
    icon: opt.unlinked ? (
      <Unlink size={14} />
    ) : opt.order === undefined ? (
      <Layers size={14} />
    ) : undefined,
    statusPill: opt.inactive ? 'متوقف' : undefined,
    statusTone: 'warning',
    meta: opt.count !== undefined ? formatShortCount(opt.count) : undefined,
    tone: opt.unlinked ? (tone === 'danger' ? 'danger' : 'warning') : 'default',
    sectionBefore:
      index === 1 && hasLeadingUnlinked ? 'التصنيفات المتاحة' : undefined,
  }));

  return (
    <CustomSelect
      label={label}
      hideLabel={hideLabel}
      value={value}
      options={mapped}
      placeholder={placeholder}
      emptyText={emptyText}
      inlineEmptyHint={onlyUnlinked ? emptyText : undefined}
      disabled={disabled}
      error={error}
      hint={hint}
      size={compact ? 'sm' : 'md'}
      tone={tone}
      menuMinWidth={compact ? 250 : 280}
      leadingIcon={<Layers size={14} />}
      onChange={onChange}
    />
  );
}
