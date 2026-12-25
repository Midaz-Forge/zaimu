#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1c35dfa59f30b04e01153ce5809fd90b3d0138e4c918691cb68078a0d254f256/contract';
import endContract from '../../snapshots/1c35dfa59f30b04e01153ce5809fd90b3d0138e4c918691cb68078a0d254f256/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ebdc5377c2c544ee52f45d928fc895088d9ac34649fe2be96c30bb3fc00e2bbb/contract';
import startContract from '../../snapshots/ebdc5377c2c544ee52f45d928fc895088d9ac34649fe2be96c30bb3fc00e2bbb/contract.json' with { type: 'json' };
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
        table: 'BankSyncLoan',
        columns: [
          col('connectionId', 'character varying(36)', {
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
          col('identity', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('loanId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('payments', 'json', {
            notNull: true,
            default: lit('{}'),
            codecRef: { codecId: 'pg/json@1' },
          }),
          col('provider', 'character varying(32)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
          }),
          col('reason', 'character varying(32)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
          }),
          col('snapshot', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('state', 'character varying(16)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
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
        constraints: [primaryKey(['id'], { name: 'BankSyncLoan_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'BankSyncLoan',
        index: 'BankSyncLoan_connection_idx',
        columns: ['connectionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'BankSyncLoan',
        index: 'BankSyncLoan_identity_key',
        columns: ['userId', 'provider', 'identity'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'BankSyncLoan',
        index: 'BankSyncLoan_loan_key',
        columns: ['loanId'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'BankSyncLoan',
        foreignKey: {
          name: 'BankSyncLoan_connectionId_fkey',
          columns: ['connectionId'],
          references: { schema: 'public', table: 'BankSyncConnection', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'BankSyncLoan',
        foreignKey: {
          name: 'BankSyncLoan_loanId_fkey',
          columns: ['loanId'],
          references: { schema: 'public', table: 'Loan', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'BankSyncLoan',
        foreignKey: {
          name: 'BankSyncLoan_userId_fkey',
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
