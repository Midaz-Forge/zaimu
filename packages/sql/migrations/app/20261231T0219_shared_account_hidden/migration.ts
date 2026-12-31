#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/d1a535ebf61faa4a9fc6cfd8f5546211a0bf53944f4baa742a55bc914139bc8d/contract';
import startContract from '../../snapshots/d1a535ebf61faa4a9fc6cfd8f5546211a0bf53944f4baa742a55bc914139bc8d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d657224af1e73672326506cacda83ec8d2a659a0f00e6ba81e64e169cedf5afe/contract';
import endContract from '../../snapshots/d657224af1e73672326506cacda83ec8d2a659a0f00e6ba81e64e169cedf5afe/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'SharedAccountHidden',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('financialAccountId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['userId', 'financialAccountId'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'SharedAccountHidden',
        index: 'SharedAccountHidden_financialAccountId_idx_4fb0d08a',
        columns: ['financialAccountId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SharedAccountHidden',
        foreignKey: {
          name: 'SharedAccountHidden_financialAccountId_fkey',
          columns: ['financialAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'SharedAccountHidden',
        foreignKey: {
          name: 'SharedAccountHidden_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
