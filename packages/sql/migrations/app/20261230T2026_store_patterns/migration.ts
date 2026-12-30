#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/33c30aba734ccba4e426530b57539db16302ef52b780ea18e7aa5be03f07895f/contract';
import startContract from '../../snapshots/33c30aba734ccba4e426530b57539db16302ef52b780ea18e7aa5be03f07895f/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/cde5cdc075dde824903408955403ac753be4bfee2d90f1f2372ebaf0edc1185b/contract';
import endContract from '../../snapshots/cde5cdc075dde824903408955403ac753be4bfee2d90f1f2372ebaf0edc1185b/contract.json' with { type: 'json' };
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
        table: 'StorePattern',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('pattern', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('storeId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
        ],
        constraints: [primaryKey(['pattern'], { name: 'StorePattern_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'StoreRule',
        column: col('prefix', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'StorePattern',
        index: 'StorePattern_storeId_idx',
        columns: ['storeId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StorePattern',
        foreignKey: {
          name: 'StorePattern_storeId_fkey',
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
