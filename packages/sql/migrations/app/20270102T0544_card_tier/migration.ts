#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/686c2ecb3a3e02255a4722b8e81f4c8f9d4842104f8cab3906cb40378a9533c9/contract';
import endContract from '../../snapshots/686c2ecb3a3e02255a4722b8e81f4c8f9d4842104f8cab3906cb40378a9533c9/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract';
import startContract from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CreditCard',
        column: col('cardTier', 'character varying(50)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 50 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
