#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4c28ec2ee427634f1e455645ad6d75c4622ccbfdef98b4a557758e6e2af951eb/contract';
import startContract from '../../snapshots/4c28ec2ee427634f1e455645ad6d75c4622ccbfdef98b4a557758e6e2af951eb/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c7f4492da25261288a59bd6011004df6e642f1e81ffa7e5c3a801219b419ac0c/contract';
import endContract from '../../snapshots/c7f4492da25261288a59bd6011004df6e642f1e81ffa7e5c3a801219b419ac0c/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'Store',
        constraint: 'Store_userId_fkey',
        kind: 'foreignKey',
      }),
      this.dropIndex({
        schema: 'public',
        table: 'Store',
        index: 'Store_userId_normalizedName_key',
      }),
      this.createTable({
        schema: 'public',
        table: 'StoreProposal',
        columns: [
          col('authorId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('baseVersion', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('kind', 'character varying(16)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('payload', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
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
          col('storeId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'StoreProposal_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'StoreTaxId',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('source', 'character varying(8)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 8 } },
          }),
          col('storeId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('taxId', 'character varying(14)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 14 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['storeId', 'taxId'], { name: 'StoreTaxId_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Store',
        column: col('mergedIntoId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Store',
        column: col('version', 'int4', {
          notNull: true,
          default: lit(1),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.dropNotNull({ schema: 'public', table: 'Store', column: 'userId' }),
      rawSql({
        id: 'stores.publishGlobally',
        label: 'Merge the per-user stores that share a normalized name into one global store',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Repoint card restrictions and drop the duplicated stores', sql: readFileSync(new URL('./publish.sql', import.meta.url), 'utf8') }],
        postcheck: [{ description: 'Every normalized store name is unique', sql: `SELECT NOT EXISTS (SELECT 1 FROM "Store" GROUP BY "normalizedName" HAVING count(*) > 1) AS result` }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Store',
        index: 'Store_mergedIntoId_idx',
        columns: ['mergedIntoId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Store',
        index: 'Store_normalizedName_key',
        columns: ['normalizedName'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Store',
        index: 'Store_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreProposal',
        index: 'StoreProposal_authorId_idx',
        columns: ['authorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreProposal',
        index: 'StoreProposal_reviewerId_idx',
        columns: ['reviewerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreProposal',
        index: 'StoreProposal_status_createdAt_idx',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreProposal',
        index: 'StoreProposal_storeId_idx',
        columns: ['storeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'StoreTaxId',
        index: 'StoreTaxId_taxId_idx',
        columns: ['taxId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Store',
        foreignKey: {
          name: 'Store_mergedIntoId_fkey',
          columns: ['mergedIntoId'],
          references: { schema: 'public', table: 'Store', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Store',
        foreignKey: {
          name: 'Store_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreProposal',
        foreignKey: {
          name: 'StoreProposal_authorId_fkey',
          columns: ['authorId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreProposal',
        foreignKey: {
          name: 'StoreProposal_reviewerId_fkey',
          columns: ['reviewerId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreProposal',
        foreignKey: {
          name: 'StoreProposal_storeId_fkey',
          columns: ['storeId'],
          references: { schema: 'public', table: 'Store', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreTaxId',
        foreignKey: {
          name: 'StoreTaxId_storeId_fkey',
          columns: ['storeId'],
          references: { schema: 'public', table: 'Store', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
