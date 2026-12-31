-- The nickname each side gave a debt person already in an accepted shared debt becomes the contact's alias.
UPDATE public."Contact" target
SET "requesterAlias"=COALESCE(target."requesterAlias",picked."requesterName"),
    "recipientAlias"=COALESCE(target."recipientAlias",picked."recipientName")
FROM (
 SELECT source."id",
  (SELECT person."name" FROM public."DebtPerson" person JOIN public."DebtConnection" connection ON connection."id"=person."connectionId"
   WHERE connection."status"='ACCEPTED' AND person."hiddenAt" IS NULL AND person."userId"=source."requesterId"
     AND ((connection."requesterId"=source."requesterId" AND connection."recipientId"=source."recipientId") OR (connection."requesterId"=source."recipientId" AND connection."recipientId"=source."requesterId"))
   ORDER BY person."updatedAt" DESC,person."id" LIMIT 1) AS "requesterName",
  (SELECT person."name" FROM public."DebtPerson" person JOIN public."DebtConnection" connection ON connection."id"=person."connectionId"
   WHERE connection."status"='ACCEPTED' AND person."hiddenAt" IS NULL AND person."userId"=source."recipientId"
     AND ((connection."requesterId"=source."requesterId" AND connection."recipientId"=source."recipientId") OR (connection."requesterId"=source."recipientId" AND connection."recipientId"=source."requesterId"))
   ORDER BY person."updatedAt" DESC,person."id" LIMIT 1) AS "recipientName"
 FROM public."Contact" source
) picked
WHERE target."id"=picked."id" AND (picked."requesterName" IS NOT NULL OR picked."recipientName" IS NOT NULL);
