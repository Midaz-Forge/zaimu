#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract';
import startContract from '../../snapshots/45b5e2512dba6328f64a93c268c93a2df9f7aa92dad56e8cf26ba3a888e473b7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/fb875b867d8e36f1df831a2c09425b386dbba05d3bb6538f6dba25f2d3f65000/contract';
import endContract from '../../snapshots/fb875b867d8e36f1df831a2c09425b386dbba05d3bb6538f6dba25f2d3f65000/contract.json' with { type: 'json' };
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
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'PointsRedemptionKind',
        members: ['BILL_PAYMENT', 'CASH', 'MILES', 'PRODUCT'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'RewardsProgramStatus',
        members: ['APPROVED', 'SUGGESTED', 'REJECTED'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'RewardsProgramType',
        members: ['AIRLINE', 'GIFT_CARD', 'OTHER', 'PRODUCT', 'SERVICE', 'STORE'],
      }),
      this.createTable({
        schema: 'public',
        table: 'PointsRedemption',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            default: fn(sql`cuid2()`),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('kind', '"PointsRedemptionKind"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'PointsRedemptionKind' } },
          }),
          col('programId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('receivedUnits', 'numeric(38,18)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
          }),
          col('referenceAmount', 'numeric(20,6)', {
            codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 20, scale: 6 } },
          }),
          col('referenceCurrency', 'character varying(3)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
          }),
          col('transactionId', 'character varying(36)', {
            notNull: true,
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
        constraints: [primaryKey(['id'], { name: 'PointsRedemption_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'RewardsProgram',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'character varying(36)', {
            notNull: true,
            default: fn(sql`cuid2()`),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('name', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('normalizedName', 'character varying(100)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('status', '"RewardsProgramStatus"', {
            notNull: true,
            default: lit('SUGGESTED'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'RewardsProgramStatus' } },
          }),
          col('type', '"RewardsProgramType"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'RewardsProgramType' } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'character varying(36)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['id'], { name: 'RewardsProgram_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'RewardsAccount',
        column: col('unitName', 'character varying(40)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'RewardsAccount',
        column: col('unitSymbol', 'character varying(12)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'PointsRedemption',
        constraint: 'PointsRedemption_transactionId_key',
        columns: ['transactionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'PointsRedemption',
        index: 'PointsRedemption_programId_idx',
        columns: ['programId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'PointsRedemption',
        index: 'PointsRedemption_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RewardsProgram',
        index: 'RewardsProgram_normalizedName_idx',
        columns: ['normalizedName'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RewardsProgram',
        index: 'RewardsProgram_status_idx',
        columns: ['status'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'PointsRedemption',
        foreignKey: {
          name: 'PointsRedemption_programId_fkey',
          columns: ['programId'],
          references: { schema: 'public', table: 'RewardsProgram', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'PointsRedemption',
        foreignKey: {
          name: 'PointsRedemption_transactionId_fkey',
          columns: ['transactionId'],
          references: { schema: 'public', table: 'Transaction', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'PointsRedemption',
        foreignKey: {
          name: 'PointsRedemption_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'RewardsProgram',
        foreignKey: {
          name: 'RewardsProgram_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
