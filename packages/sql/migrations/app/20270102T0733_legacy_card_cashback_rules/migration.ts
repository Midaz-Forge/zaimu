#!/usr/bin/env -S node
import type {
  Contract as End,
  Contract as Start,
} from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract';
import endContract from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract.json' with { type: 'json' };
import startContract from '../../snapshots/6d0f3b36c1c3dd4eb63eeeb2dec27e15c3bd8a0b6f42c74b08e792722ed67876/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      rawSql({
        id: 'cashback.legacyCardRules',
        invariantId: 'cashback.legacyCardRules.v1',
        label: 'Move legacy card cashback rewards into the default cashback rule and global yield',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{
          description: 'Convert legacy card cashback rules in institutions, profiles and proposals',
          sql: readFileSync(new URL('./legacy-card-cashback.sql', import.meta.url), 'utf8'),
        }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
