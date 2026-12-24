#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract';
import endContract from '../../snapshots/20c9a73064cb785eb43d55095590386cf2f75c9e3b2b28c66f1805c7e18bb3a6/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b2631bef5223bbadf96e260e65de9d9c1302f7cda3b40dfb73bcde7d1b214062/contract';
import startContract from '../../snapshots/b2631bef5223bbadf96e260e65de9d9c1302f7cda3b40dfb73bcde7d1b214062/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'MonthlyBudget',
        column: col('matchTitle', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'MonthlyBudget',
        column: col('storeName', 'character varying(200)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
        }),
      }),
      rawSql({
        id: 'check.MonthlyBudget_values_check',
        label: 'Allow store budgets',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [
          {
            description: 'Recreate the budget values check with the STORE source',
            sql: `ALTER TABLE public."MonthlyBudget" DROP CONSTRAINT IF EXISTS "MonthlyBudget_values_check", ADD CONSTRAINT "MonthlyBudget_values_check" CHECK ((((((source)::text = 'UNCATEGORIZED'::text) AND (amount >= (0)::numeric)) OR (((source)::text <> 'UNCATEGORIZED'::text) AND (amount > (0)::numeric))) AND ((currency)::text ~ '^[A-Z]{3}$'::text) AND ((source)::text = ANY ((ARRAY['TAG'::character varying, 'STORE'::character varying, 'STATEMENTS'::character varying, 'CUSTOM'::character varying, 'RESERVE'::character varying, 'UNCATEGORIZED'::character varying])::text[])) AND (((source)::text = 'TAG'::text) = ("tag" IS NOT NULL)) AND (((source)::text = 'STORE'::text) = ("storeName" IS NOT NULL)) AND (("startMonth")::text ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text) AND (("endMonth" IS NULL) OR ((("endMonth")::text ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text) AND (("endMonth")::text >= ("startMonth")::text)))));`,
          },
        ],
        postcheck: [
          {
            description: 'The check knows the STORE source',
            sql: `SELECT pg_get_constraintdef(oid) LIKE '%STORE%' AS result FROM pg_constraint WHERE conname = 'MonthlyBudget_values_check'`,
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
