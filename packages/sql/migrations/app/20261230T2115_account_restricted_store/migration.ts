#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/24a72bb31c3b1745494a261e5293290e3d7e8fa49f0dc4849b460715860c186c/contract';
import endContract from '../../snapshots/24a72bb31c3b1745494a261e5293290e3d7e8fa49f0dc4849b460715860c186c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/cde5cdc075dde824903408955403ac753be4bfee2d90f1f2372ebaf0edc1185b/contract';
import startContract from '../../snapshots/cde5cdc075dde824903408955403ac753be4bfee2d90f1f2372ebaf0edc1185b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'FinancialAccount',
        column: col('restrictedStoreId', 'character varying(36)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 36 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'FinancialAccount',
        index: 'FinancialAccount_restrictedStoreId_idx',
        columns: ['restrictedStoreId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'FinancialAccount',
        foreignKey: {
          name: 'FinancialAccount_restrictedStoreId_fkey',
          columns: ['restrictedStoreId'],
          references: { schema: 'public', table: 'Store', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
