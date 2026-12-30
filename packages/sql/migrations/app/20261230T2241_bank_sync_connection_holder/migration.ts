#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/24a72bb31c3b1745494a261e5293290e3d7e8fa49f0dc4849b460715860c186c/contract';
import startContract from '../../snapshots/24a72bb31c3b1745494a261e5293290e3d7e8fa49f0dc4849b460715860c186c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c4b6bd05c1e816f21490817b5a8d6f42523fa9c258f9e6deaa82a437c0956b30/contract';
import endContract from '../../snapshots/c4b6bd05c1e816f21490817b5a8d6f42523fa9c258f9e6deaa82a437c0956b30/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'BankSyncConnection',
        column: col('holderTaxIdEnding', 'character varying(16)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 16 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'BankSyncConnection',
        column: col('holderTaxIdLabel', 'character varying(32)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
