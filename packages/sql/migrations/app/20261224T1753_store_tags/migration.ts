#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/b2631bef5223bbadf96e260e65de9d9c1302f7cda3b40dfb73bcde7d1b214062/contract';
import endContract from '../../snapshots/b2631bef5223bbadf96e260e65de9d9c1302f7cda3b40dfb73bcde7d1b214062/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract';
import startContract from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract.json' with { type: 'json' };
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
