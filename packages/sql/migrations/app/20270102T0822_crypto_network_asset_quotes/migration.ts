#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/09dd7b7a308510c9185ad50d493d16e8734ca3bfb0c04ab191f72784c269420f/contract';
import endContract from '../../snapshots/09dd7b7a308510c9185ad50d493d16e8734ca3bfb0c04ab191f72784c269420f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract';
import startContract from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CryptoNetworkAssetManualQuote',
        columns: [
          col('assetCode', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('date', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'character varying(36)', {
            notNull: true,
            default: fn(sql`cuid2()`),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('networkId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('price', 'numeric(38,18)', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('quoteCurrency', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('sourceTime', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        columns: [
          col('assetCode', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('baseAssetCode', 'character varying(12)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('baseAssetUnits', 'numeric(38,18)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('baseNetworkId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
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
          col('pegCurrency', 'character varying(3)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['networkId', 'assetCode'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetworkAssetManualQuote',
        index: 'CryptoNetworkAssetManualQuote_identity_key',
        columns: ['networkId', 'assetCode', 'date'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        index: 'CryptoNetworkAssetQuote_assetCode_idx_5ca58f33',
        columns: ['assetCode'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        index: 'CryptoNetworkAssetQuote_baseAssetCode_idx_bdeab68d',
        columns: ['baseAssetCode'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        index: 'CryptoNetworkAssetQuote_baseNetworkId_idx_08da25a0',
        columns: ['baseNetworkId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetManualQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetManualQuote_networkId_fkey',
          columns: ['networkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetManualQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetManualQuote_assetCode_fkey',
          columns: ['assetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetQuote_networkId_fkey',
          columns: ['networkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetQuote_assetCode_fkey',
          columns: ['assetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetQuote_baseAssetCode_fkey',
          columns: ['baseAssetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAssetQuote',
        foreignKey: {
          name: 'CryptoNetworkAssetQuote_baseNetworkId_fkey',
          columns: ['baseNetworkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
