import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { POLICY_CATEGORIES, PolicyCategory } from './entities/policy.entity';

export const POLICY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizeSlug = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const parseOptionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
};

export class ListPublicPoliciesQuery {
  @ApiPropertyOptional({
    type: 'string',
    enum: ['legal', 'operational'],
    description:
      'Optional policy category filter (legal = store-facing legal documents, operational = delivery/payment/cancellation policies).',
    example: 'legal',
  })
  @IsOptional()
  @IsIn(POLICY_CATEGORIES, {
    message: 'category must be legal or operational.',
  })
  category?: PolicyCategory;

  @ApiPropertyOptional({
    type: 'boolean',
    default: false,
    description:
      'When true, embeds ordered clauses (sections) inside each policy item. Default false returns lightweight summaries.',
    example: false,
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean({ message: 'include_sections must be true or false.' })
  include_sections?: boolean;
}

export class ListAdminPoliciesQuery {
  @ApiPropertyOptional({
    type: 'string',
    enum: ['legal', 'operational'],
    description: 'Optional policy category filter.',
    example: 'operational',
  })
  @IsOptional()
  @IsIn(POLICY_CATEGORIES, {
    message: 'category must be legal or operational.',
  })
  category?: PolicyCategory;

  @ApiPropertyOptional({
    type: 'boolean',
    description:
      'Optional filter for active (published) vs inactive (draft) policies.',
    example: true,
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;
}

export class PolicySectionInputDto {
  @ApiProperty({
    type: 'string',
    description: 'Heading of the individual rule or clause.',
    minLength: 2,
    maxLength: 200,
    example: 'رسوم التوصيل الشفافة',
    required: true,
  })
  @Transform(trim)
  @IsString({ message: 'Enter the clause title as text.' })
  @Length(2, 200, {
    message: 'Clause title must be between 2 and 200 characters.',
  })
  title!: string;

  @ApiProperty({
    type: 'string',
    description:
      'Full rule text. Use new lines for paragraphs and "- " lines for bullet items.',
    minLength: 10,
    maxLength: 10000,
    example:
      'تطبّق منصة أكيلة رسوم توصيل موحّدة قدرها 30.00 جنيه مصري (EGP) وتظهر بوضوح قبل تأكيد الطلب.',
    required: true,
  })
  @Transform(trim)
  @IsString({ message: 'Enter the clause content as text.' })
  @Length(10, 10000, {
    message: 'Clause content must be between 10 and 10000 characters.',
  })
  content!: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Optional 1-based display order within the policy.',
    example: 1,
  })
  @IsOptional()
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;
}

export class CreatePolicyDto {
  @ApiProperty({
    type: 'string',
    description:
      'Unique URL-safe lowercase slug used by mobile apps and public /legal/{slug} pages.',
    minLength: 2,
    maxLength: 80,
    pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
    example: 'loyalty-policy',
    required: true,
  })
  @Transform(normalizeSlug)
  @IsString({ message: 'Enter the policy slug as text.' })
  @Length(2, 80, { message: 'slug must be between 2 and 80 characters.' })
  @Matches(POLICY_SLUG_PATTERN, {
    message:
      'slug must use lowercase English letters, digits, and single hyphens only (e.g. loyalty-policy).',
  })
  slug!: string;

  @ApiProperty({
    type: 'string',
    enum: ['legal', 'operational'],
    description: 'Policy group category.',
    example: 'operational',
    required: true,
  })
  @IsIn(POLICY_CATEGORIES, {
    message: 'category must be legal or operational.',
  })
  category!: PolicyCategory;

  @ApiProperty({
    type: 'string',
    description: 'Human-readable policy title displayed to users.',
    minLength: 2,
    maxLength: 150,
    example: 'سياسة نقاط الولاء',
    required: true,
  })
  @Transform(trim)
  @IsString({ message: 'Enter the policy title as text.' })
  @Length(2, 150, {
    message: 'Policy title must be between 2 and 150 characters.',
  })
  title!: string;

  @ApiProperty({
    type: 'string',
    description: 'Short summary explaining what this policy covers.',
    minLength: 5,
    maxLength: 500,
    example: 'توضّح قواعد اكتساب واستبدال نقاط الولاء على الطلبات المؤهلة.',
    required: true,
  })
  @Transform(trim)
  @IsString({ message: 'Enter the policy summary as text.' })
  @Length(5, 500, {
    message: 'Policy summary must be between 5 and 500 characters.',
  })
  summary!: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Optional 1-based position in the policy list.',
    example: 7,
  })
  @IsOptional()
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;

  @ApiPropertyOptional({
    type: 'boolean',
    default: true,
    description: 'Whether the policy is published on public/mobile endpoints.',
    example: true,
  })
  @IsOptional()
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;

  @ApiPropertyOptional({
    type: [PolicySectionInputDto],
    description: 'Optional initial ordered clauses (sections) for the policy.',
    example: [
      {
        title: 'آلية اكتساب النقاط',
        content:
          'يكتسب العميل نقاط ولاء تلقائيًا بعد اكتمال تسليم الطلبات المؤهلة.',
      },
    ],
  })
  @IsOptional()
  @IsArray({ message: 'sections must be a list of clauses.' })
  @ArrayMinSize(1, {
    message: 'Provide at least one clause when sending sections.',
  })
  @ArrayMaxSize(50, {
    message: 'A policy can include at most 50 clauses at creation.',
  })
  @ValidateNested({ each: true })
  @Type(() => PolicySectionInputDto)
  sections?: PolicySectionInputDto[];
}

export class UpdatePolicyDto {
  @ApiPropertyOptional({
    type: 'string',
    enum: ['legal', 'operational'],
    description: 'Updated policy group category.',
    example: 'operational',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsIn(POLICY_CATEGORIES, {
    message: 'category must be legal or operational.',
  })
  category?: PolicyCategory;

  @ApiPropertyOptional({
    type: 'string',
    description: 'Updated human-readable policy title.',
    minLength: 2,
    maxLength: 150,
    example: 'سياسة التوصيل المحدّثة',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Enter the policy title as text.' })
  @Length(2, 150, {
    message: 'Policy title must be between 2 and 150 characters.',
  })
  title?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'Updated short policy summary.',
    minLength: 5,
    maxLength: 500,
    example: 'توضّح نطاق التوصيل ورسومه ومسؤوليات الأطراف.',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Enter the policy summary as text.' })
  @Length(5, 500, {
    message: 'Policy summary must be between 5 and 500 characters.',
  })
  summary?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Updated 1-based position in the policy list.',
    example: 2,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;

  @ApiPropertyOptional({
    type: 'boolean',
    description:
      'Publish (true) or hide as draft (false). Mandatory store system policies remain active.',
    example: true,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'is_active must be true or false.' })
  is_active?: boolean;
}

export class CreatePolicySectionDto extends PolicySectionInputDto {}

export class UpdatePolicySectionDto {
  @ApiPropertyOptional({
    type: 'string',
    description: 'Updated heading of the clause.',
    minLength: 2,
    maxLength: 200,
    example: 'رسوم التوصيل والشفافية',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Enter the clause title as text.' })
  @Length(2, 200, {
    message: 'Clause title must be between 2 and 200 characters.',
  })
  title?: string;

  @ApiPropertyOptional({
    type: 'string',
    description:
      'Updated clause text. Use new lines for paragraphs and "- " for bullet points.',
    minLength: 10,
    maxLength: 10000,
    example: 'تطبّق منصة أكيلة رسوم توصيل موحّدة قدرها 30.00 جنيه مصري (EGP).',
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Enter the clause content as text.' })
  @Length(10, 10000, {
    message: 'Clause content must be between 10 and 10000 characters.',
  })
  content?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Updated 1-based position of the clause inside the policy.',
    example: 1,
  })
  @ValidateIf((_o, value: unknown) => value !== undefined)
  @IsInt({ message: 'display_order must be a whole number.' })
  @Min(1, { message: 'display_order must be at least 1.' })
  @Max(500, { message: 'display_order must be 500 or less.' })
  display_order?: number;
}
