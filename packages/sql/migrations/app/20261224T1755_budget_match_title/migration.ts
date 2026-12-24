#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9c72b8b63f2324d024d6e2567ddb9482a902b80f2e8d6cbf6a33ff9f708e95dd/contract';
import endContract from '../../snapshots/9c72b8b63f2324d024d6e2567ddb9482a902b80f2e8d6cbf6a33ff9f708e95dd/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract';
import startContract from '../../snapshots/b841ba458903bf3237b1bc3dda4df2c5c2ae8c1841a81d5a4ec91e6b993acea1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'MonthlyBudget',
        column: col('matchTitle', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
