import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsDateString,
  Matches,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { QuoteDto } from '../cart/cart.dto';
import { PaginationQuery } from '../users/admin.dto';
import { ORDER_STATUSES, OrderStatus } from './entities/order.entity';

const EASTERN_ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

const trimNullableNotes = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

export function normalizeOrderIdQuery(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const cleaned = value
    .replace(/[٠-٩]/g, (d) => String(EASTERN_ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .trim()
    .replace(/^#+/, '')
    .trim();
  return cleaned.length ? cleaned : undefined;
}

export const OPERATIONAL_ORDER_SORTS = [
  'newest',
  'oldest',
  'order_id_desc',
  'order_id_asc',
] as const;
export type OperationalOrderSort = (typeof OPERATIONAL_ORDER_SORTS)[number];

export class CheckoutDto extends QuoteDto {
  @ApiProperty({
    type: 'string',
    description:
      'Optional order-level delivery/kitchen notes. Whitespace-only input is stored as null.',
    nullable: true,
    maxLength: 10000,
    example: 'Call on arrival',
    required: false,
  })
  @Transform(trimNullableNotes)
  @ValidateIf((_o, v: unknown) => v !== undefined && v !== null)
  @IsString({ message: 'Enter notes as text.' })
  @MaxLength(10000, { message: 'Notes must be 10,000 characters or fewer.' })
  notes?: string | null;
}
export class ListOrdersQuery extends PaginationQuery {
  @ApiProperty({
    type: 'string',
    description:
      'active: Pending, Accepted, Picked_Up; history: Delivered, Rejected, Cancelled, Failed.',
    nullable: true,
    enum: ['active', 'history'],
    required: false,
  })
  @IsOptional()
  @IsIn(['active', 'history'], { message: 'Choose active or history.' })
  scope?: 'active' | 'history';
  @ApiProperty({
    type: 'string',
    description: 'status.',
    nullable: true,
    enum: [
      'Pending',
      'Accepted',
      'Picked_Up',
      'Delivered',
      'Rejected',
      'Cancelled',
      'Failed',
    ],
    required: false,
  })
  @IsOptional()
  @IsIn(ORDER_STATUSES, { message: 'Choose a valid order status.' })
  status?: OrderStatus;
}

export class OperationalOrdersQuery extends PaginationQuery {
  @ApiProperty({
    type: 'string',
    description: 'status.',
    nullable: true,
    enum: [
      'Pending',
      'Accepted',
      'Picked_Up',
      'Delivered',
      'Rejected',
      'Cancelled',
      'Failed',
    ],
    required: false,
  })
  @IsOptional()
  @IsIn(ORDER_STATUSES, { message: 'Choose a valid order status.' })
  status?: OrderStatus;
  @ApiProperty({
    type: 'string',
    description:
      'Inclusive start of this calendar day in Africa/Cairo (YYYY-MM-DD). Must not follow date_to.',
    nullable: true,
    format: 'date',
    example: '2026-11-01',
    required: false,
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Use YYYY-MM-DD for the start date.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a valid start date.' })
  date_from?: string;
  @ApiProperty({
    type: 'string',
    description:
      'Inclusive end of this calendar day in Africa/Cairo (YYYY-MM-DD).',
    nullable: true,
    format: 'date',
    example: '2026-11-30',
    required: false,
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Use YYYY-MM-DD for the end date.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a valid end date.' })
  date_to?: string;

  @ApiProperty({
    type: 'string',
    description:
      'Optional restaurant ID filter (applied only on Admin operational order listing).',
    nullable: true,
    pattern: '^[1-9]\\d{0,18}$',
    example: '10',
    required: false,
  })
  @IsOptional()
  @Matches(/^[1-9]\d{0,18}$/, { message: 'Enter a valid restaurant ID.' })
  rest_id?: string;

  @ApiProperty({
    type: 'string',
    description:
      'Optional exact order ID search filter (accepts optional leading # and Arabic/Persian digits).',
    nullable: true,
    pattern: '^[1-9]\\d{0,18}$',
    example: '1248',
    required: false,
  })
  @Transform(({ value }: { value: unknown }) => normalizeOrderIdQuery(value))
  @IsOptional()
  @Matches(/^[1-9]\d{0,18}$/, { message: 'Enter a valid order ID.' })
  order_id?: string;

  @ApiProperty({
    type: 'string',
    description:
      'Optional sort order: newest (default, created_at DESC), oldest (created_at ASC), order_id_desc, or order_id_asc.',
    nullable: true,
    enum: ['newest', 'oldest', 'order_id_desc', 'order_id_asc'],
    example: 'newest',
    required: false,
  })
  @IsOptional()
  @IsIn(OPERATIONAL_ORDER_SORTS, {
    message: 'Choose newest, oldest, order_id_desc, or order_id_asc.',
  })
  sort?: OperationalOrderSort;
}
export class AssignDriverDto {
  @ApiProperty({
    type: 'string',
    description:
      'Positive PostgreSQL BIGINT ID as a decimal string (maximum 9223372036854775807).',
    pattern: '^[1-9]\\d{0,18}$',
    example: '1',
    required: true,
  })
  @Matches(/^[1-9]\d{0,18}$/, { message: 'Enter a valid driver ID.' })
  driver_id!: string;
}
export class EmptyOrderActionDto {}

export const ANALYTICS_RANGES = ['today', '7d', '30d', '90d', 'all'] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export class AdminAnalyticsQuery {
  @ApiProperty({
    type: 'string',
    description:
      'Analytics window in Africa/Cairo time: today, 7d, 30d (default), 90d, or all.',
    enum: ['today', '7d', '30d', '90d', 'all'],
    required: false,
    nullable: true,
    example: '30d',
  })
  @IsOptional()
  @IsIn(ANALYTICS_RANGES, {
    message: 'Choose today, 7d, 30d, 90d, or all.',
  })
  range?: AnalyticsRange;
}

export class DeliveryAnalyticsQuery {
  @ApiProperty({
    type: 'string',
    description:
      'Delivery analytics window in Africa/Cairo time: today, 7d, 30d (default), 90d, or all.',
    enum: ['today', '7d', '30d', '90d', 'all'],
    required: false,
    nullable: true,
    example: '30d',
  })
  @IsOptional()
  @IsIn(ANALYTICS_RANGES, {
    message: 'Choose today, 7d, 30d, 90d, or all.',
  })
  range?: AnalyticsRange;
}

export class RestaurantAnalyticsQuery {
  @ApiProperty({
    type: 'string',
    description:
      'Restaurant analytics window in Africa/Cairo time: today, 7d, 30d (default), 90d, or all.',
    enum: ['today', '7d', '30d', '90d', 'all'],
    required: false,
    nullable: true,
    example: '30d',
  })
  @IsOptional()
  @IsIn(ANALYTICS_RANGES, {
    message: 'Choose today, 7d, 30d, 90d, or all.',
  })
  range?: AnalyticsRange;
}

export class AdminRestaurantAnalyticsQuery extends RestaurantAnalyticsQuery {
  @ApiProperty({
    type: 'string',
    description:
      'Optional inclusive custom start calendar day in Africa/Cairo (YYYY-MM-DD). Must be provided together with date_to.',
    nullable: true,
    format: 'date',
    example: '2026-11-01',
    required: false,
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Use YYYY-MM-DD for the start date.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a valid start date.' })
  date_from?: string;

  @ApiProperty({
    type: 'string',
    description:
      'Optional inclusive custom end calendar day in Africa/Cairo (YYYY-MM-DD). Must be provided together with date_from.',
    nullable: true,
    format: 'date',
    example: '2026-11-30',
    required: false,
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Use YYYY-MM-DD for the end date.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a valid end date.' })
  date_to?: string;
}
