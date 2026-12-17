import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { validateEnvironment } from '../config/environment';
import { databaseOptions } from '../database/database.options';
import { AuthCryptoService } from '../modules/auth/auth-crypto.service';
import { encryptRestaurantPassword } from '../common/crypto/credential-vault';

loadEnv({ quiet: true });

async function main(): Promise<void> {
  const targetPassword = process.env.TARGET_PASSWORD ?? '';
  if (
    targetPassword.length < 8 ||
    targetPassword.length > 128 ||
    !/\p{L}/u.test(targetPassword) ||
    !/\p{Nd}/u.test(targetPassword)
  ) {
    console.error(
      'Set TARGET_PASSWORD to a valid password (8-128 chars with at least one letter and one digit).',
    );
    process.exitCode = 1;
    return;
  }

  let db: DataSource | undefined;
  try {
    const settings = validateEnvironment(process.env);
    const crypto = new AuthCryptoService(new ConfigService(settings));
    db = new DataSource(databaseOptions(settings));
    await db.initialize();

    const rows = (await db.query(
      `SELECT u.user_id::text AS user_id, u.email
       FROM users u
       INNER JOIN restaurant_profiles r ON r.user_id = u.user_id
       WHERE u.role = 'Restaurant' AND u.deleted_at IS NULL
       ORDER BY u.user_id ASC`,
    )) as Array<{ user_id: string; email: string }>;

    const prepared = await Promise.all(
      rows.map(async (row) => ({
        user_id: row.user_id,
        email: row.email,
        password_hash: await crypto.hashPassword(targetPassword),
        portal_password_enc: encryptRestaurantPassword(
          targetPassword,
          row.user_id,
          settings.JWT_SECRET,
        ),
      })),
    );

    await db.transaction(async (manager) => {
      for (const item of prepared) {
        await manager.query(
          `UPDATE users
             SET password_hash = $2, updated_at = NOW()
           WHERE user_id = $1`,
          [item.user_id, item.password_hash],
        );
        await manager.query(
          `UPDATE restaurant_profiles
             SET portal_password_enc = $2, updated_at = NOW()
           WHERE user_id = $1`,
          [item.user_id, item.portal_password_enc],
        );
        await manager.query(
          `UPDATE auth_sessions
             SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [item.user_id],
        );
      }
    });

    console.log(
      `Updated password hash and encrypted vault for ${prepared.length} restaurant account(s).`,
    );
  } catch (error) {
    console.error(
      'Failed to reset restaurant passwords:',
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
  } finally {
    if (db?.isInitialized) await db.destroy();
  }
}

void main();
