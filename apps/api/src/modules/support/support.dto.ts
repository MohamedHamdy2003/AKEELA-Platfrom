import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export const E164_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
export const SUPPORT_PHONE_PATTERN = /^(?:\+[1-9]\d{7,14}|[1-9]\d{3,5})$/;

const EASTERN_ARABIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeSupportPhone(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value
    .replace(/[٠-٩]/g, (d) => String(EASTERN_ARABIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[\s\-()]/g, '')
    .trim();
}

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimNullable = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string') return value;
  const cleaned = value.trim();
  return cleaned.length > 0 ? cleaned : null;
};

const parseOptionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
};

export class ListAdminSupportPhonesQuery {
  @ApiPropertyOptional({
    type: 'boolean',
    description:
      'Optional filter for active (publicly visible) vs inactive (hidden) support numbers.',
    example: true,
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;
}

export class CreateSupportPhoneDto {
  @ApiProperty({
    type: 'string',
    description:
      'Descriptive label for this support line (e.g. customer support, order inquiries, complaints).',
    minLength: 2,
    maxLength: 100,
    example: 'خدمة العملاء الرئيسية',
    required: true,
  })
  @Transform(trim)
  @IsString({ message: 'Enter the support line label as text.' })
  @Length(2, 100, {
    message: 'Label must be between 2 and 100 characters.',
  })
  label!: string;

  @ApiProperty({
    type: 'string',
    description:
      'Support phone number in international E.164 format (+2010...) or a 4-6 digit hotline (e.g. 19123). Spaces and dashes are stripped.',
    pattern: '^(\\+[1-9][0-9]{7,14}|[1-9][0-9]{3,5})$',
    example: '+201001234567',
    required: true,
  })
  @Transform(({ value }: { value: unknown }) => normalizeSupportPhone(value))
  @IsString({ message: 'Enter the phone number as text.' })
  @Matches(SUPPORT_PHONE_PATTERN, {
    message:
      'Enter an international phone number starting with + (8-15 digits) or a 4-6 digit hotline.',
  })
  phone_number!: string;

  @ApiPropertyOptional({
    type: 'boolean',
    default: false,
    description:
      'Whether this number also accepts WhatsApp messages (requires international + format).',
    example: true,
  })
  @IsOptional()
  @IsBoolean({ message: 'has_whatsapp must be true or false.' })
  has_whatsapp?: boolean;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    maxLength: 120,
    description:
      'Optional working hours note shown to customers (e.g. "يوميًا 9:00 ص – 2:00 ص").',
    example: 'يوميًا من 9:00 صباحًا حتى 2:00 صباحًا',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined && value !== null)
  @Transform(trimNullable)
  @ValidateIf((_o, value: unknown) => value !== undefined && value !== null)
  @IsString({ message: 'Enter working hours as text.' })
  @MaxLength(120, {
    message: 'Working hours must be 120 characters or fewer.',
  })
  working_hours?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Optional 1-based display order.',
    example: 1,
  })
  @IsOptional()
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;

  @ApiPropertyOptional({
    type: 'boolean',
    default: true,
    description: 'Whether this phone number is visible to customers.',
    example: true,
  })
  @IsOptional()
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;
}

export class UpdateSupportPhoneDto {
  @ApiPropertyOptional({
    type: 'string',
    description: 'Updated label for this support line.',
    minLength: 2,
    maxLength: 100,
    example: 'دعم الطلبات والشكاوى',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Enter the support line label as text.' })
  @Length(2, 100, {
    message: 'Label must be between 2 and 100 characters.',
  })
  label?: string;

  @ApiPropertyOptional({
    type: 'string',
    description:
      'Updated phone number in international E.164 format (+2010...) or a 4-6 digit hotline.',
    pattern: '^(\\+[1-9][0-9]{7,14}|[1-9][0-9]{3,5})$',
    example: '+201009876543',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) => normalizeSupportPhone(value))
  @IsString({ message: 'Enter the phone number as text.' })
  @Matches(SUPPORT_PHONE_PATTERN, {
    message:
      'Enter an international phone number starting with + (8-15 digits) or a 4-6 digit hotline.',
  })
  phone_number?: string;

  @ApiPropertyOptional({
    type: 'boolean',
    description:
      'Whether this number accepts WhatsApp messages (requires international + format).',
    example: true,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'has_whatsapp must be true or false.' })
  has_whatsapp?: boolean;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    maxLength: 120,
    description: 'Updated working hours note (send null to clear).',
    example: '24 ساعة يوميًا',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined && value !== null)
  @Transform(trimNullable)
  @ValidateIf((_o, value: unknown) => value !== undefined && value !== null)
  @IsString({ message: 'Enter working hours as text.' })
  @MaxLength(120, {
    message: 'Working hours must be 120 characters or fewer.',
  })
  working_hours?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Updated 1-based display order.',
    example: 1,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;

  @ApiPropertyOptional({
    type: 'boolean',
    description: 'Whether this phone number is visible to customers.',
    example: true,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;
}
