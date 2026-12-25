#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1c35dfa59f30b04e01153ce5809fd90b3d0138e4c918691cb68078a0d254f256/contract';
import startContract from '../../snapshots/1c35dfa59f30b04e01153ce5809fd90b3d0138e4c918691cb68078a0d254f256/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6ee8c1f231e39743c7615c87f08268012c1d15730736df37bf0cf9b8e5662320/contract';
import endContract from '../../snapshots/6ee8c1f231e39743c7615c87f08268012c1d15730736df37bf0cf9b8e5662320/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      rawSql({
        id: 'loans.listPayments',
        invariantId: 'loans.listPayments.v1',
        label: 'List every loan payment made from an account as a visible transaction',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Unhide payment expenses and create the missing ones', sql: readFileSync(new URL('./payments.sql', import.meta.url), 'utf8') }],
        postcheck: [],
      }),
      this.dropIndex({
        schema: 'public',
        table: 'LoanPayment',
        index: 'LoanPayment_transactionId_idx',
      }),
      this.createIndex({
        schema: 'public',
        table: 'LoanPayment',
        index: 'LoanPayment_transactionId_loanId_idx',
        columns: ['transactionId', 'loanId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
