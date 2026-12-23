#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/b33be682169022946624672cb8fe7e8d8f4ad320046536ea9a5a1fd59f1f6a2c/contract';
import endContract from '../../snapshots/b33be682169022946624672cb8fe7e8d8f4ad320046536ea9a5a1fd59f1f6a2c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c09045ecded296dac2fbfad3248ee55365868f6e50e5a27d15f484214c6b79d7/contract';
import startContract from '../../snapshots/c09045ecded296dac2fbfad3248ee55365868f6e50e5a27d15f484214c6b79d7/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'BankSyncRun',
        column: col('environment', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ImportFileJob',
        column: col('environment', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'OutboxEvent',
        column: col('environment', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
