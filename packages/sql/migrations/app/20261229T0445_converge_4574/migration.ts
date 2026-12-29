#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/457460086ce35c8bb257420e65ea75d4718cd72457ba58d1e7ce6176fc40e924/contract';
import startContract from '../../snapshots/457460086ce35c8bb257420e65ea75d4718cd72457ba58d1e7ce6176fc40e924/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract';
import endContract from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, col, lit, primaryKey, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'CryptoNetworkAsset',
        columns: [
          col('assetCode', 'character varying(12)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
          }),
          col('native', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('networkId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['networkId', 'assetCode'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('pegCurrency', 'character varying(3)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('allowedAssetCodes', 'character varying(12)[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 }, many: true },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('allowedDestinationIds', 'character varying(36)[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 }, many: true },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('chainId', 'character varying(20)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('coingeckoId', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('iconUrl', 'character varying(500)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetwork',
        column: col('syncedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'CryptoNetwork',
        constraint: 'CryptoNetwork_allowedAssetCodes_elem_not_null_c4bb6f1f',
        expression: sql`array_position("allowedAssetCodes", NULL) IS NULL`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'CryptoNetwork',
        constraint: 'CryptoNetwork_allowedDestinationIds_elem_not_null_7e3e653c',
        expression: sql`array_position("allowedDestinationIds", NULL) IS NULL`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetwork',
        index: 'CryptoNetwork_chainId_key',
        columns: ['chainId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'CryptoNetwork',
        index: 'CryptoNetwork_coingeckoId_key',
        columns: ['coingeckoId'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CryptoNetworkAsset',
        foreignKey: {
          name: 'CryptoNetworkAsset_networkId_fkey',
          columns: ['networkId'],
          references: { schema: 'public', table: 'CryptoNetwork', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      // Same data step as 20261229T0426_crypto_network_catalog, which databases on this branch never ran.
      rawSql({
        id: 'cryptoNetwork.linkPublicIdentities',
        invariantId: 'cryptoNetwork.linkPublicIdentities.v1',
        label: 'Link the seeded networks to their CoinGecko and EIP-155 identities',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Set identities and native assets of seeded networks', sql: readFileSync(new URL('../20261229T0426_crypto_network_catalog/identities.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
