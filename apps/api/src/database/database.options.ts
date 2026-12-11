import { join } from 'node:path';
import { DataSourceOptions } from 'typeorm';
import { Environment } from '../config/environment';

export function databaseOptions(
  config: Pick<Environment, 'DATABASE_URL' | 'DATABASE_SSL'>,
): DataSourceOptions {
  const extension = __filename.endsWith('.ts') ? 'ts' : 'js';
  return {
    type: 'postgres',
    url: config.DATABASE_URL,
    ssl: config.DATABASE_SSL ? { rejectUnauthorized: true } : false,
    entities: [join(__dirname, '..', 'modules', '**', `*.entity.${extension}`)],
    migrations: [join(__dirname, 'migrations', `*.${extension}`)],
    synchronize: false,
    dropSchema: false,
    migrationsRun: false,
    logging: false,
    extra: {
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      idle_in_transaction_session_timeout: 30000,
    },
    invalidWhereValuesBehavior: { null: 'throw', undefined: 'throw' },
  };
}
