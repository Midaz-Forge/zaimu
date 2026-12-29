#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/6c5e61138f12d9e80c52f1b11fd3b16ff03781ea4706bf97e3a476ef52f9aa3c/contract';
import endContract from '../../snapshots/6c5e61138f12d9e80c52f1b11fd3b16ff03781ea4706bf97e3a476ef52f9aa3c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f97950e8c57552bbf5b5ed7254935bcfb36b95e6b69082ae189d33dbd84b9ccf/contract';
import startContract from '../../snapshots/f97950e8c57552bbf5b5ed7254935bcfb36b95e6b69082ae189d33dbd84b9ccf/contract.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { Migration, MigrationCLI, col, lit, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetworkAsset',
        column: col('isDefault', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CryptoNetworkAsset',
        column: col('quoteCoinId', 'character varying(70)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 70 } },
        }),
      }),
      rawSql({
        id: 'cryptoNetwork.defaultNetworks',
        invariantId: 'cryptoNetwork.defaultNetworks.v1',
        label: 'Set the default network of native assets and request a catalog sync',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Mark default networks and reset the sync date', sql: readFileSync(new URL('./default-networks.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
