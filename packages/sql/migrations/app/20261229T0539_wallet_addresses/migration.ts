#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract';
import startContract from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f97950e8c57552bbf5b5ed7254935bcfb36b95e6b69082ae189d33dbd84b9ccf/contract';
import endContract from '../../snapshots/f97950e8c57552bbf5b5ed7254935bcfb36b95e6b69082ae189d33dbd84b9ccf/contract.json' with { type: 'json' };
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
        table: 'ChainSyncRecord',
        columns: [
          col('addressId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('amount', 'numeric(38,18)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('assetCode', 'character varying(12)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('contract', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('counterparty', 'character varying(120)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('direction', 'character varying(3)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
          }),
          col('fee', 'numeric(38,18)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('hash', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('identity', 'character varying(300)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('occurredAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('reason', 'character varying(24)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 24 } },
          }),
          col('state', 'character varying(16)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('symbol', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('tokenName', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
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
      this.createTable({
        schema: 'public',
        table: 'CryptoAccountAddress',
        columns: [
          col('address', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('attemptedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('cursor', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('error', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('financialAccountId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('lastSyncedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('lockedUntil', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('networkId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('status', 'character varying(16)', {
            notNull: true,
            default: lit('IDLE'),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('workerToken', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'CryptoTokenDecision',
        columns: [
          col('assetCode', 'character varying(12)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('contract', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('networkId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('userId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['userId', 'networkId', 'contract'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChainSyncRecord',
        index: 'ChainSyncRecord_addressId_state_idx_1ad6deb6',
        columns: ['addressId', 'state'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChainSyncRecord',
        index: 'ChainSyncRecord_hash_idx_d25bc543',
        columns: ['hash'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChainSyncRecord',
        index: 'ChainSyncRecord_identity_key',
        columns: ['addressId', 'identity'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChainSyncRecord',
        index: 'ChainSyncRecord_transactionId_idx_d3180832',
        columns: ['transactionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAccountAddress',
        index: 'CryptoAccountAddress_attemptedAt_idx_b99fe373',
        columns: ['attemptedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAccountAddress',
        index: 'CryptoAccountAddress_identity_key',
        columns: ['financialAccountId', 'networkId', 'address'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoAccountAddress',
        index: 'CryptoAccountAddress_networkId_address_idx_a73623ad',
        columns: ['networkId', 'address'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoTokenDecision',
        index: 'CryptoTokenDecision_assetCode_idx_5ca58f33',
        columns: ['assetCode'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoTokenDecision',
        index: 'CryptoTokenDecision_networkId_idx_3898b184',
        columns: ['networkId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChainSyncRecord',
        foreignKey: {
          name: 'ChainSyncRecord_address_fkey',
          columns: ['addressId'],
          references: { schema: 'public', table: 'CryptoAccountAddress', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChainSyncRecord',
        foreignKey: {
          name: 'ChainSyncRecord_transaction_fkey',
          columns: ['transactionId'],
          references: { schema: 'public', table: 'Transaction', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoAccountAddress',
        foreignKey: {
          name: 'CryptoAccountAddress_account_fkey',
          columns: ['financialAccountId'],
          references: { schema: 'public', table: 'FinancialAccount', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoAccountAddress',
        foreignKey: {
          name: 'CryptoAccountAddress_network_fkey',
          columns: ['networkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoTokenDecision',
        foreignKey: {
          name: 'CryptoTokenDecision_asset_fkey',
          columns: ['assetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoTokenDecision',
        foreignKey: {
          name: 'CryptoTokenDecision_network_fkey',
          columns: ['networkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoTokenDecision',
        foreignKey: {
          name: 'CryptoTokenDecision_user_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
