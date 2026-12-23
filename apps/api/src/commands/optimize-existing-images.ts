import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import {
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { validateEnvironment } from '../config/environment';
import { databaseOptions } from '../database/database.options';
import {
  encodeOptimizedWebp,
  ImageTarget,
} from '../modules/images/image-encoder';

loadEnv({ quiet: true });

const MANAGED_WEBP_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;
const MIN_SAVINGS_RATIO = 0.08;

function extractManagedFilename(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /\/images\/([0-9a-f-]+\.webp)(?:[?#].*)?$/i.exec(url);
  const name = match?.[1]?.toLowerCase();
  return name && MANAGED_WEBP_FILE.test(name) ? name : null;
}

async function resolveTargetMap(
  db: DataSource,
): Promise<Map<string, ImageTarget>> {
  const targets = new Map<string, ImageTarget>();

  const [avatars, restaurants, offers, products] = await Promise.all([
    db.query(
      `SELECT cus_avatar_url AS url FROM customer_profiles WHERE cus_avatar_url IS NOT NULL`,
    ) as Promise<Array<{ url: string }>>,
    db.query(
      `SELECT rest_image_url_mobile AS url FROM restaurant_profiles WHERE rest_image_url_mobile IS NOT NULL`,
    ) as Promise<Array<{ url: string }>>,
    db.query(
      `SELECT offer_image_url AS url FROM offers WHERE offer_image_url IS NOT NULL`,
    ) as Promise<Array<{ url: string }>>,
    db.query(
      `SELECT prod_image_url AS url FROM products WHERE prod_image_url IS NOT NULL`,
    ) as Promise<Array<{ url: string }>>,
  ]);

  // Priority order if a filename were ever referenced twice: keep largest needed target.
  for (const row of avatars) {
    const f = extractManagedFilename(row.url);
    if (f) targets.set(f, 'avatar');
  }
  for (const row of products) {
    const f = extractManagedFilename(row.url);
    if (f) targets.set(f, 'product');
  }
  for (const row of offers) {
    const f = extractManagedFilename(row.url);
    if (f) targets.set(f, 'offer');
  }
  for (const row of restaurants) {
    const f = extractManagedFilename(row.url);
    if (f) targets.set(f, 'restaurant');
  }
  return targets;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  let db: DataSource | undefined;

  try {
    const settings = validateEnvironment(process.env);
    const storageDir = settings.IMAGE_STORAGE_PATH;
    db = new DataSource(databaseOptions(settings));
    await db.initialize();

    const targetMap = await resolveTargetMap(db);
    const entries = await readdir(storageDir);
    const managedFiles = entries.filter((name) => MANAGED_WEBP_FILE.test(name));

    let totalBefore = 0;
    let totalAfter = 0;
    let optimizedCount = 0;
    let skippedCount = 0;

    for (const filename of managedFiles) {
      const fullPath = join(storageDir, filename);
      const fileStat = await stat(fullPath);
      if (!fileStat.isFile()) continue;

      const beforeBytes = fileStat.size;
      totalBefore += beforeBytes;

      const target: ImageTarget =
        targetMap.get(filename.toLowerCase()) ?? 'product';
      const originalBuffer = await readFile(fullPath);

      let encoded: Buffer;
      try {
        encoded = await encodeOptimizedWebp(originalBuffer, target);
      } catch {
        totalAfter += beforeBytes;
        skippedCount += 1;
        continue;
      }

      const savingsRatio =
        beforeBytes > 0 ? (beforeBytes - encoded.length) / beforeBytes : 0;

      if (encoded.length >= beforeBytes || savingsRatio < MIN_SAVINGS_RATIO) {
        totalAfter += beforeBytes;
        skippedCount += 1;
        continue;
      }

      totalAfter += encoded.length;
      optimizedCount += 1;

      if (!dryRun) {
        const tmpPath = join(storageDir, `.${filename}.opt.tmp`);
        try {
          await writeFile(tmpPath, encoded, { mode: 0o644 });
          await rename(tmpPath, fullPath);
        } catch (err) {
          await unlink(tmpPath).catch(() => undefined);
          throw err;
        }
      }
    }

    const beforeMb = (totalBefore / 1_048_576).toFixed(2);
    const afterMb = (totalAfter / 1_048_576).toFixed(2);
    const savedPct =
      totalBefore > 0
        ? (((totalBefore - totalAfter) / totalBefore) * 100).toFixed(1)
        : '0.0';

    console.log(
      `${dryRun ? '[DRY RUN] ' : ''}Scanned ${managedFiles.length} image(s): optimized ${optimizedCount}, kept ${skippedCount}. Total size: ${beforeMb}MB -> ${afterMb}MB (-${savedPct}%).`,
    );
  } catch (error) {
    console.error(
      'Failed to optimize existing images:',
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
  } finally {
    if (db?.isInitialized) await db.destroy();
  }
}

void main();
