#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/457460086ce35c8bb257420e65ea75d4718cd72457ba58d1e7ce6176fc40e924/contract';
import endContract from '../../snapshots/457460086ce35c8bb257420e65ea75d4718cd72457ba58d1e7ce6176fc40e924/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6316e8753031b9f03a53c1431556a2fa993fec04c75daaebcee8900afefcfa51/contract';
import startContract from '../../snapshots/6316e8753031b9f03a53c1431556a2fa993fec04c75daaebcee8900afefcfa51/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('baseAssetCode', 'character varying(12)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 12 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'Asset',
        index: 'Asset_baseAssetCode_idx_bdeab68d',
        columns: ['baseAssetCode'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Asset',
        foreignKey: {
          name: 'Asset_baseAssetCode_fkey',
          columns: ['baseAssetCode'],
          references: { schema: 'public', table: 'Asset', columns: ['code'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
