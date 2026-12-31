#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/4a115524060a9252e62d7686b0088f53dda6ace83d44aeb29e3b5aed7e72056b/contract';
import endContract from '../../snapshots/4a115524060a9252e62d7686b0088f53dda6ace83d44aeb29e3b5aed7e72056b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d657224af1e73672326506cacda83ec8d2a659a0f00e6ba81e64e169cedf5afe/contract';
import startContract from '../../snapshots/d657224af1e73672326506cacda83ec8d2a659a0f00e6ba81e64e169cedf5afe/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'BankSyncConnection',
        column: col('holderTaxIdHash', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'BankSyncRecord',
        column: col('counterpartyTaxIdHash', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'BankSyncRecord',
        column: col('transferMatchedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'BankSyncRecord',
        index: 'BankSyncRecord_counterparty_idx',
        columns: ['userId', 'counterpartyTaxIdHash'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
