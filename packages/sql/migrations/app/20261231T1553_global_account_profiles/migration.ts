#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/014538269f517259dcc38e9820216d7d22997bc7bc8f88aeca8cd2f40b0f0604/contract';
import startContract from '../../snapshots/014538269f517259dcc38e9820216d7d22997bc7bc8f88aeca8cd2f40b0f0604/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a214af75e4b65cb9b09476a40244a504c22ae307ac3e27d761c89997c7bf1bff/contract';
import endContract from '../../snapshots/a214af75e4b65cb9b09476a40244a504c22ae307ac3e27d761c89997c7bf1bff/contract.json' with { type: 'json' };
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
      rawSql({
        id: 'yieldProfiles.dedupeNames',
        invariantId: 'yieldProfiles.dedupeNames.v1',
        label: 'Give profiles that shared a name in one scope a unique name',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Rename duplicate profile names once', sql: readFileSync(new URL('./dedupe-names.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'YieldProfile',
        constraint: 'YieldProfile_userId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'YieldProfile',
        constraint: 'YieldProfile_userId_name_key',
      }),
      this.dropColumn({ schema: 'public', table: 'YieldProfile', column: 'userId' }),
      this.createTable({
        schema: 'public',
        table: 'YieldProfileProposal',
        columns: [
          col('authorId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('baseVersion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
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
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('yieldProfileId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'YieldProfile',
        column: col('version', 'int4', {
          notNull: true,
          default: lit(1),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'YieldProfile',
        constraint: 'YieldProfile_institutionId_name_key',
        columns: ['institutionId', 'name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'YieldProfileProposal',
        index: 'YieldProfileProposal_authorId_idx_e47547ed',
        columns: ['authorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'YieldProfileProposal',
        index: 'YieldProfileProposal_reviewerId_idx_25a27b4e',
        columns: ['reviewerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'YieldProfileProposal',
        index: 'YieldProfileProposal_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'YieldProfileProposal',
        index: 'YieldProfileProposal_yieldProfileId_idx_f7796e44',
        columns: ['yieldProfileId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'YieldProfileProposal',
        foreignKey: {
          name: 'YieldProfileProposal_authorId_fkey',
          columns: ['authorId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'YieldProfileProposal',
        foreignKey: {
          name: 'YieldProfileProposal_reviewerId_fkey',
          columns: ['reviewerId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'YieldProfileProposal',
        foreignKey: {
          name: 'YieldProfileProposal_yieldProfileId_fkey',
          columns: ['yieldProfileId'],
          references: { schema: 'public', table: 'YieldProfile', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
