#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/248348f98b17e374dc6c23eb26ec872c7793896f461e619dba21a4377edc706b/contract';
import endContract from '../../snapshots/248348f98b17e374dc6c23eb26ec872c7793896f461e619dba21a4377edc706b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d53381607d07f7cba4f27b55721ea3a81e393c28c3536236b018a69d2b8c1433/contract';
import startContract from '../../snapshots/d53381607d07f7cba4f27b55721ea3a81e393c28c3536236b018a69d2b8c1433/contract.json' with { type: 'json' };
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
      this.createTable({
        schema: 'public',
        table: 'Contact',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('recipientId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('requesterId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('respondedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('status', 'character varying(16)', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Transaction',
        column: col('awaitingAccountSide', 'character varying(16)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Transaction',
        column: col('counterpartUserId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'Contact',
        index: 'Contact_recipientId_status_idx',
        columns: ['recipientId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Contact',
        index: 'Contact_requesterId_recipientId_key',
        columns: ['requesterId', 'recipientId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Transaction',
        index: 'Transaction_userId_awaitingAccountSide_idx',
        columns: ['userId', 'awaitingAccountSide'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Contact',
        foreignKey: {
          name: 'Contact_recipientId_fkey',
          columns: ['recipientId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Contact',
        foreignKey: {
          name: 'Contact_requesterId_fkey',
          columns: ['requesterId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      rawSql({
        id: 'contacts.awaitingTransferGuard',
        label: 'Let the sender write the side of a transfer its owner has not assigned to an account',
        operationClass: 'additive', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Extend the shared write barrier', sql: readFileSync(new URL('./transfer-guard.sql', import.meta.url), 'utf8') }],
        postcheck: [{ description: 'The function is present', sql: `SELECT to_regprocedure('public.zaimu_awaiting_transfer_write_allowed(text,jsonb)') IS NOT NULL AS result` }],
      }),
      rawSql({
        id: 'contacts.backfill',
        invariantId: 'contacts.backfill.v1',
        label: 'Associate people who already accepted a shared debt or a data share',
        operationClass: 'data', target: { id: 'postgres' }, precheck: [],
        execute: [{ description: 'Create one association per pair', sql: readFileSync(new URL('./backfill.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
