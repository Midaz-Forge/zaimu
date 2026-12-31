-- Profiles are global now: two owners may have used the same name for the same institution.
-- Keep the first and make the others unique so the new unique constraint holds.
UPDATE "public"."YieldProfile" profile
SET "name" = left(profile."name", 80) || ' (' || left(profile."id", 8) || ')'
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "institutionId", "name" ORDER BY "createdAt", "id") AS "position"
  FROM "public"."YieldProfile"
) duplicate
WHERE profile."id" = duplicate."id" AND duplicate."position" > 1;
