#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2f50c5dc1793ad753e55bcd97353074f582b994f78dd2789d1c275dc9dc63320/contract';
import startContract from '../../snapshots/2f50c5dc1793ad753e55bcd97353074f582b994f78dd2789d1c275dc9dc63320/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e85252fe404db7075a9b88664bbb673606f28f8bcecb1d03e7cc8448b4c5b349/contract';
import endContract from '../../snapshots/e85252fe404db7075a9b88664bbb673606f28f8bcecb1d03e7cc8448b4c5b349/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'StoreRule',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('description', 'character varying(500)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('storeId', 'character varying(36)', {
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
        constraints: [primaryKey(['id'], { name: 'StoreRule_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreRule',
        index: 'StoreRule_storeId_idx',
        columns: ['storeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreRule',
        index: 'StoreRule_userId_description_key',
        columns: ['userId', 'description'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreRule',
        foreignKey: {
          name: 'StoreRule_storeId_fkey',
          columns: ['storeId'],
          references: { schema: 'public', table: 'Store', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreRule',
        foreignKey: {
          name: 'StoreRule_userId_fkey',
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
