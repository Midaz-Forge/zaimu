#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7f62f4c09213bd3d3be5cff14692fb6a52b8bc18c047e2a4101e60ade0cf9a6d/contract';
import startContract from '../../snapshots/7f62f4c09213bd3d3be5cff14692fb6a52b8bc18c047e2a4101e60ade0cf9a6d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a4d8c6284da2641f8f577c9507136bdbed45176e3ace464f2ccb93d7dbf4aac5/contract';
import endContract from '../../snapshots/a4d8c6284da2641f8f577c9507136bdbed45176e3ace464f2ccb93d7dbf4aac5/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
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
        table: 'DebtEventPreference',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('eventId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('financialAccountId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            default: fn(sql`cuid2()`),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('tags', 'character varying(50)[]', {
            notNull: true,
            default: lit([]),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 50 }, many: true },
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
        constraints: [
          primaryKey(['id'], { name: 'DebtEventPreference_pkey' }),
          checkExpression(
            'DebtEventPreference_tags_elem_not_null_aecbe9e2',
            sql`array_position("tags", NULL) IS NULL`,
          ),
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtEventPreference',
        index: 'DebtEventPreference_eventId_userId_key',
        columns: ['eventId', 'userId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtEventPreference',
        index: 'DebtEventPreference_financialAccountId_idx',
        columns: ['financialAccountId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'DebtEventPreference',
        index: 'DebtEventPreference_userId_idx',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DebtEventPreference',
        foreignKey: {
          name: 'DebtEventPreference_eventId_fkey',
          columns: ['eventId'],
          references: { schema: 'public', table: 'DebtEvent', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DebtEventPreference',
        foreignKey: {
          name: 'DebtEventPreference_financialAccountId_fkey',
          columns: ['financialAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'DebtEventPreference',
        foreignKey: {
          name: 'DebtEventPreference_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
