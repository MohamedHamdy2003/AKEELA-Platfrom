import sharp from 'sharp';

sharp.cache(false);
sharp.concurrency(1);

export type ImageTarget = 'avatar' | 'restaurant' | 'product' | 'offer';

export interface ImageCompressionProfile {
  maxDimension: number;
  quality: number;
  fallbackQuality: number;
  maxTargetBytes: number;
}

/**
 * Per-target perceptual WebP compression profiles tuned for mobile Retina displays
 * (2x-3x DPR) and web portals:
 * - Preserves crisp food color fidelity via `preset: 'photo'` + `smartSubsample: true`
 * - Uses max libwebp compression (`effort: 6`) once at upload time to minimize every download
 * - Applies an adaptive second pass if a noisy photo exceeds `maxTargetBytes`, preventing
 *   300-400KB outliers from stalling Home/Menu rendering on mobile networks.
 */
export const IMAGE_COMPRESSION_PROFILES: Record<
  ImageTarget,
  ImageCompressionProfile
> = {
  avatar: {
    maxDimension: 384,
    quality: 74,
    fallbackQuality: 64,
    maxTargetBytes: 35 * 1024,
  },
  product: {
    maxDimension: 768,
    quality: 74,
    fallbackQuality: 66,
    maxTargetBytes: 90 * 1024,
  },
  offer: {
    maxDimension: 800,
    quality: 74,
    fallbackQuality: 66,
    maxTargetBytes: 95 * 1024,
  },
  restaurant: {
    maxDimension: 900,
    quality: 75,
    fallbackQuality: 66,
    maxTargetBytes: 110 * 1024,
  },
};

export async function encodeOptimizedWebp(
  buffer: Buffer,
  target: ImageTarget,
): Promise<Buffer> {
  const decoder = sharp(buffer, {
    limitInputPixels: 16_777_216,
    failOn: 'error',
  });
  const meta = await decoder.metadata();
  if (
    !['jpeg', 'png', 'webp'].includes(meta.format ?? '') ||
    (meta.pages ?? 1) > 1
  ) {
    throw new Error('Unsupported or animated image format.');
  }

  const profile = IMAGE_COMPRESSION_PROFILES[target];
  const resized = decoder.rotate().resize({
    width: profile.maxDimension,
    height: profile.maxDimension,
    fit: 'inside',
    withoutEnlargement: true,
  });

  const primary = await resized
    .clone()
    .webp({
      quality: profile.quality,
      effort: 6,
      preset: 'photo',
      smartSubsample: true,
    })
    .toBuffer();

  if (primary.length <= profile.maxTargetBytes) {
    return primary;
  }

  const tighter = await resized
    .clone()
    .webp({
      quality: profile.fallbackQuality,
      effort: 6,
      preset: 'photo',
      smartSubsample: true,
    })
    .toBuffer();

  return tighter.length < primary.length ? tighter : primary;
}
