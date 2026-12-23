DO $$
BEGIN
  -- Stores with the same normalized name become one: the oldest row stays and card restrictions follow it.
  UPDATE "CreditCard" card
  SET "restrictedStoreId" = ranked."keptId"
  FROM (
    SELECT "id", first_value("id") OVER (PARTITION BY "normalizedName" ORDER BY "createdAt", "id") AS "keptId"
    FROM "Store"
  ) ranked
  WHERE card."restrictedStoreId" = ranked."id" AND ranked."id" <> ranked."keptId";

  DELETE FROM "Store" store
  USING (
    SELECT "id", first_value("id") OVER (PARTITION BY "normalizedName" ORDER BY "createdAt", "id") AS "keptId"
    FROM "Store"
  ) ranked
  WHERE store."id" = ranked."id" AND ranked."id" <> ranked."keptId";
END $$;
