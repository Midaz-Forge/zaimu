#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/c09045ecded296dac2fbfad3248ee55365868f6e50e5a27d15f484214c6b79d7/contract';
import endContract from '../../snapshots/c09045ecded296dac2fbfad3248ee55365868f6e50e5a27d15f484214c6b79d7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c7f4492da25261288a59bd6011004df6e642f1e81ffa7e5c3a801219b419ac0c/contract';
import startContract from '../../snapshots/c7f4492da25261288a59bd6011004df6e642f1e81ffa7e5c3a801219b419ac0c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropIndex({ schema: 'public', table: 'account', index: 'account_issuer_accountId_key' }),
      this.dropNotNull({ schema: 'public', table: 'account', column: 'issuer' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
