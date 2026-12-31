#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7f62f4c09213bd3d3be5cff14692fb6a52b8bc18c047e2a4101e60ade0cf9a6d/contract';
import endContract from '../../snapshots/7f62f4c09213bd3d3be5cff14692fb6a52b8bc18c047e2a4101e60ade0cf9a6d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a214af75e4b65cb9b09476a40244a504c22ae307ac3e27d761c89997c7bf1bff/contract';
import startContract from '../../snapshots/a214af75e4b65cb9b09476a40244a504c22ae307ac3e27d761c89997c7bf1bff/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Asset',
        column: col('baseAssetUnits', 'numeric(38,18)', {
          codecRef: { codecId: 'pg/numeric@1', typeParams: { precision: 38, scale: 18 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
