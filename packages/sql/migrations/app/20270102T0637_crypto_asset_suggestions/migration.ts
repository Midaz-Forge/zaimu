#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/061bea207fbb92856608a0bfba9b0de1b93ccf2af3dc502e02d921e6b2ffa9a3/contract';
import startContract from '../../snapshots/061bea207fbb92856608a0bfba9b0de1b93ccf2af3dc502e02d921e6b2ffa9a3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract';
import endContract from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CryptoAssetProposal',
        columns: [
          col('assetCode', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('authorId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reviewedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('reviewerId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('status', 'character varying(16)', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('status', 'character varying(24)', {
          notNull: true,
          default: lit('APPROVED'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 24 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('userId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ChainSyncRecord',
        column: col('decimals', 'int2', { codecRef: { codecId: 'pg/int2@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAssetProposal',
        index: 'CryptoAssetProposal_assetCode_idx_5ca58f33',
        columns: ['assetCode'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAssetProposal',
        index: 'CryptoAssetProposal_authorId_idx_e47547ed',
        columns: ['authorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAssetProposal',
        index: 'CryptoAssetProposal_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Asset',
        foreignKey: {
          name: 'Asset_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoAssetProposal',
        foreignKey: {
          name: 'CryptoAssetProposal_assetCode_fkey',
          columns: ['assetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoAssetProposal',
        foreignKey: {
          name: 'CryptoAssetProposal_authorId_fkey',
          columns: ['authorId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoAssetProposal',
        foreignKey: {
          name: 'CryptoAssetProposal_reviewerId_fkey',
          columns: ['reviewerId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
