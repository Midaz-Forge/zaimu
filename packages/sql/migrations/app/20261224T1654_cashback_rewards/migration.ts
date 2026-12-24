#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7f2d2bb5ab9482ab7457cc7fcc059b31c6ff1de8116cf65a0cac18202a971b82/contract';
import startContract from '../../snapshots/7f2d2bb5ab9482ab7457cc7fcc059b31c6ff1de8116cf65a0cac18202a971b82/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract';
import endContract from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract.json' with { type: 'json' };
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
        table: 'CashbackRefresh',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('creditPurchaseId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('environment', 'character varying(64)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('rematch', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('transactionId', 'character varying(36)', {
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
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'CashbackReward',
        columns: [
          col('amount', 'numeric(38,18)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('assetCode', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('autoCredit', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('baseAmount', 'numeric(20,6)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 20, scale: 6 } },
          }),
          col('baseCurrency', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('cancelledAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('creditPurchaseId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('creditSource', 'character varying(8)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 8 } },
          }),
          col('creditTransactionId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('destinationAccountId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('estimatedDate', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('institutionId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('name', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('networkId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('notifiedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('purchaseDate', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('rate', 'numeric(7,4)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 7, scale: 4 } },
          }),
          col('replacesCardCashback', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('ruleId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('sourceAmount', 'numeric(38,18)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('transactionId', 'character varying(36)', {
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
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'CashbackRewardReversal',
        columns: [
          col('absorbed', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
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
          col('refundId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('rewardId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('transactionId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CashbackReward',
        constraint: 'CashbackReward_creditTransactionId_key',
        columns: ['creditTransactionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CashbackRewardReversal',
        constraint: 'CashbackRewardReversal_rewardId_refundId_key',
        columns: ['rewardId', 'refundId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'CashbackRewardReversal',
        constraint: 'CashbackRewardReversal_transactionId_key',
        columns: ['transactionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CashbackRefresh',
        index: 'CashbackRefresh_createdAt_idx',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CashbackReward',
        index: 'CashbackReward_destinationAccountId_idx',
        columns: ['destinationAccountId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CashbackReward',
        index: 'CashbackReward_purchase_rule_key',
        columns: ['creditPurchaseId', 'ruleId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'CashbackReward',
        index: 'CashbackReward_transaction_rule_key',
        columns: ['transactionId', 'ruleId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'CashbackReward',
        index: 'CashbackReward_userId_estimatedDate_idx',
        columns: ['userId', 'estimatedDate'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackRefresh',
        foreignKey: {
          name: 'CashbackRefresh_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackReward',
        foreignKey: {
          name: 'CashbackReward_creditPurchaseId_fkey',
          columns: ['creditPurchaseId'],
          references: { schema: 'public', table: 'CreditPurchaseRecord', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackReward',
        foreignKey: {
          name: 'CashbackReward_creditTransactionId_fkey',
          columns: ['creditTransactionId'],
          references: { schema: 'public', table: 'Transaction', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackReward',
        foreignKey: {
          name: 'CashbackReward_destinationAccountId_fkey',
          columns: ['destinationAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackReward',
        foreignKey: {
          name: 'CashbackReward_transactionId_fkey',
          columns: ['transactionId'],
          references: { schema: 'public', table: 'Transaction', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackReward',
        foreignKey: {
          name: 'CashbackReward_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackRewardReversal',
        foreignKey: {
          name: 'CashbackRewardReversal_rewardId_fkey',
          columns: ['rewardId'],
          references: { schema: 'public', table: 'CashbackReward', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CashbackRewardReversal',
        foreignKey: {
          name: 'CashbackRewardReversal_transactionId_fkey',
          columns: ['transactionId'],
          references: { schema: 'public', table: 'Transaction', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
