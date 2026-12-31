-- Whoever already accepted a shared debt or a data share is an associated person: keep that permission.
INSERT INTO public."Contact" ("id","requesterId","recipientId","status","createdAt","respondedAt")
SELECT gen_random_uuid()::text,pair."requesterId",pair."recipientId",'ACCEPTED',pair."createdAt",pair."respondedAt"
FROM (
 SELECT DISTINCT ON (LEAST(source."requesterId",source."recipientId"),GREATEST(source."requesterId",source."recipientId")) source.*
 FROM (
  SELECT "requesterId","recipientId","createdAt","respondedAt" FROM public."DebtConnection" WHERE "status"='ACCEPTED'
  UNION ALL
  SELECT "ownerId","recipientId","createdAt","respondedAt" FROM public."DataShare" WHERE "status"='ACCEPTED'
 ) source
 WHERE source."requesterId"<>source."recipientId"
 ORDER BY LEAST(source."requesterId",source."recipientId"),GREATEST(source."requesterId",source."recipientId"),source."createdAt"
) pair
WHERE NOT EXISTS (SELECT 1 FROM public."Contact" contact
 WHERE (contact."requesterId"=pair."requesterId" AND contact."recipientId"=pair."recipientId")
    OR (contact."requesterId"=pair."recipientId" AND contact."recipientId"=pair."requesterId"));
