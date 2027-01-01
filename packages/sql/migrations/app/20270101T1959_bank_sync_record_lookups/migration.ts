#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract';
import endContract from '../../snapshots/6f54640529dcd67f2363ae38cc28ef9b68d765bab5b08f305de9de86968c55d2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a4d8c6284da2641f8f577c9507136bdbed45176e3ace464f2ccb93d7dbf4aac5/contract';
import startContract from '../../snapshots/a4d8c6284da2641f8f577c9507136bdbed45176e3ace464f2ccb93d7dbf4aac5/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'BankSyncRecord',
        index: 'BankSyncRecord_localId_idx',
        columns: ['localId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'BankSyncRecord',
        index: 'BankSyncRecord_reviewItemId_idx',
        columns: ['reviewItemId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
