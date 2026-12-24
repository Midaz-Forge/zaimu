#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract';
import endContract from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8665168b99ee591e11793ef09cf7b188eb89c2c547d2c9c45ee17dd7d59faee5/contract';
import startContract from '../../snapshots/8665168b99ee591e11793ef09cf7b188eb89c2c547d2c9c45ee17dd7d59faee5/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'StoreTag',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('storeId', 'character varying(36)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
          }),
          col('tag', 'character varying(50)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 50 } },
          }),
        ],
        constraints: [primaryKey(['storeId', 'tag'], { name: 'StoreTag_pkey' })],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'StoreTag',
        foreignKey: {
          name: 'StoreTag_storeId_fkey',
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
