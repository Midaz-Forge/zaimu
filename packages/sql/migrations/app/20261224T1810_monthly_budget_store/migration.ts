#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/8665168b99ee591e11793ef09cf7b188eb89c2c547d2c9c45ee17dd7d59faee5/contract';
import endContract from '../../snapshots/8665168b99ee591e11793ef09cf7b188eb89c2c547d2c9c45ee17dd7d59faee5/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9c72b8b63f2324d024d6e2567ddb9482a902b80f2e8d6cbf6a33ff9f708e95dd/contract';
import startContract from '../../snapshots/9c72b8b63f2324d024d6e2567ddb9482a902b80f2e8d6cbf6a33ff9f708e95dd/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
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
