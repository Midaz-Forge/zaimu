-- One Contact row per unordered user pair, shared by every association flow.
-- Keep one existing row per pair (prefer accepted, then pending, then oldest).
WITH ranked AS (
  SELECT "id",
    row_number() OVER (
      PARTITION BY LEAST("requesterId","recipientId"), GREATEST("requesterId","recipientId")
      ORDER BY CASE "status" WHEN 'ACCEPTED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, "createdAt", "id"
    ) AS rn
  FROM public."Contact"
)
DELETE FROM public."Contact" c USING ranked r WHERE c."id"=r."id" AND r.rn>1;

-- Create the missing Contact for every pair present in the child tables.
WITH source AS (
  SELECT "ownerId" AS "requesterId","recipientId","status"::text AS "status","respondedAt","createdAt" FROM public."DataShare"
  UNION ALL
  SELECT "requesterId","recipientId","status"::text AS "status","respondedAt","createdAt" FROM public."DebtConnection"
), normalized AS (
  SELECT "requesterId","recipientId",
    CASE "status" WHEN 'ENDED' THEN 'REVOKED' ELSE "status" END AS "status",
    "respondedAt","createdAt"
  FROM source
), picked AS (
  SELECT DISTINCT ON (LEAST("requesterId","recipientId"), GREATEST("requesterId","recipientId"))
    "requesterId","recipientId","status","respondedAt","createdAt"
  FROM normalized
  ORDER BY LEAST("requesterId","recipientId"), GREATEST("requesterId","recipientId"),
    CASE "status" WHEN 'ACCEPTED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END,
    "createdAt","requesterId","recipientId"
)
INSERT INTO public."Contact" ("id","requesterId","recipientId","status","respondedAt","createdAt")
SELECT gen_random_uuid()::text,p."requesterId",p."recipientId",p."status",p."respondedAt",p."createdAt"
FROM picked p
WHERE NOT EXISTS (
  SELECT 1 FROM public."Contact" c
  WHERE (c."requesterId"=p."requesterId" AND c."recipientId"=p."recipientId")
     OR (c."requesterId"=p."recipientId" AND c."recipientId"=p."requesterId")
);

-- An accepted child makes the pair accepted.
UPDATE public."Contact" c SET "status"='ACCEPTED', "respondedAt"=COALESCE(c."respondedAt", now())
WHERE c."status" <> 'ACCEPTED' AND (
  EXISTS (
    SELECT 1 FROM public."DataShare" s WHERE s."status"='ACCEPTED'
      AND ((s."ownerId"=c."requesterId" AND s."recipientId"=c."recipientId")
        OR (s."ownerId"=c."recipientId" AND s."recipientId"=c."requesterId"))
  ) OR EXISTS (
    SELECT 1 FROM public."DebtConnection" d WHERE d."status"='ACCEPTED'
      AND ((d."requesterId"=c."requesterId" AND d."recipientId"=c."recipientId")
        OR (d."requesterId"=c."recipientId" AND d."recipientId"=c."requesterId"))
  )
);

UPDATE public."DataShare" s SET "contactId"=c."id"
FROM public."Contact" c
WHERE (c."requesterId"=s."ownerId" AND c."recipientId"=s."recipientId")
   OR (c."requesterId"=s."recipientId" AND c."recipientId"=s."ownerId");

UPDATE public."DebtConnection" d SET "contactId"=c."id"
FROM public."Contact" c
WHERE (c."requesterId"=d."requesterId" AND c."recipientId"=d."recipientId")
   OR (c."requesterId"=d."recipientId" AND c."recipientId"=d."requesterId");

UPDATE public."DebtPerson" p SET "contactId"=d."contactId"
FROM public."DebtConnection" d
WHERE p."connectionId"=d."id";

-- The nicknames each side already gave a linked debt person become the contact aliases when still empty.
UPDATE public."Contact" c SET
 "requesterAlias"=COALESCE(c."requesterAlias", (
   SELECT p."name" FROM public."DebtPerson" p JOIN public."DebtConnection" d ON d."id"=p."connectionId"
   WHERE d."contactId"=c."id" AND p."userId"=c."requesterId" AND p."hiddenAt" IS NULL
   ORDER BY p."updatedAt" DESC, p."id" LIMIT 1)),
 "recipientAlias"=COALESCE(c."recipientAlias", (
   SELECT p."name" FROM public."DebtPerson" p JOIN public."DebtConnection" d ON d."id"=p."connectionId"
   WHERE d."contactId"=c."id" AND p."userId"=c."recipientId" AND p."hiddenAt" IS NULL
   ORDER BY p."updatedAt" DESC, p."id" LIMIT 1))
WHERE c."requesterAlias" IS NULL OR c."recipientAlias" IS NULL;
