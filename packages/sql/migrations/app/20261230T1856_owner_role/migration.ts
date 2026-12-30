#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/33c30aba734ccba4e426530b57539db16302ef52b780ea18e7aa5be03f07895f/contract';
import endContract from '../../snapshots/33c30aba734ccba4e426530b57539db16302ef52b780ea18e7aa5be03f07895f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e85252fe404db7075a9b88664bbb673606f28f8bcecb1d03e7cc8448b4c5b349/contract';
import startContract from '../../snapshots/e85252fe404db7075a9b88664bbb673606f28f8bcecb1d03e7cc8448b4c5b349/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';
import { readFileSync } from 'node:fs';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'user',
        index: 'User_role_idx',
        columns: ['role'],
      }),
      rawSql({
        id: 'auth.ownerRole',
        invariantId: 'auth.ownerRole.v1',
        label: 'Introduce the OWNER role and promote existing administrators',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{ description: 'Allow OWNER, promote administrators and update the ownership guard', sql: readFileSync(new URL('./owner-role.sql', import.meta.url), 'utf8') }],
        postcheck: [{ description: 'OWNER role is allowed by the user role check constraint', sql: `SELECT pg_get_constraintdef(oid) LIKE '%OWNER%' AS result FROM pg_constraint WHERE conrelid='public."user"'::regclass AND conname='user_role_check'` }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
