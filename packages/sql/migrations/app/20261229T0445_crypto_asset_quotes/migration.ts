#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/402d0c2fd6b30dce257b914d99954ccdbe253e76d4521f840c26a35dff2296d9/contract';
import startContract from '../../snapshots/402d0c2fd6b30dce257b914d99954ccdbe253e76d4521f840c26a35dff2296d9/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract';
import endContract from '../../snapshots/47c695041db325b50594d0bab232a8ad39119c5347e0fa55e5427f1f97699ecd/contract.json' with { type: 'json' };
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
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('pegCurrency', 'character varying(3)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 3 } },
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
