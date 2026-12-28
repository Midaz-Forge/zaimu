#!/usr/bin/env -S node
import type {
  Contract as End,
  Contract as Start,
} from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract';
import endContract from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract.json' with { type: 'json' };
import startContract from '../../snapshots/916ca86b980a18ef12892c46f574ba6e321b5642054fdc71a39d9b6cfd668900/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      rawSql({
        id: 'institutions.profileRuleOverrides',
        invariantId: 'institutions.profileRuleOverrides.v1',
        label: 'Keep in each institution profile only the rules that differ from the institution',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Reduce complete profile rules to their differences', sql: readFileSync(new URL('./overrides.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
