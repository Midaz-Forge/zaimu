-- Both rows of a transfer between people created in one step share the exact creation instant, and the person who
-- linked them is who created them. Pairs linked later keep an unknown creator, shown as each row's owner.
DO $$
BEGIN
  PERFORM set_config('zaimu.account_transfer', 'on', true);
  UPDATE "Transaction" t
  SET "createdByUserId" = t."linkedByUserId"
  FROM "Transaction" twin
  WHERE twin."id" = t."counterpartTransactionId"
    AND twin."counterpartTransactionId" = t."id"
    AND twin."createdAt" = t."createdAt"
    AND twin."linkedByUserId" = t."linkedByUserId";
  PERFORM set_config('zaimu.account_transfer', 'off', true);
END $$;
