-- Existing rules matched at the start or the whole description; new rules default to matching anywhere.
UPDATE public."StorePattern" SET "position"='STARTS';
UPDATE public."StoreRule" SET "position"=CASE WHEN "prefix" THEN 'STARTS' ELSE 'EXACT' END;
UPDATE public."StoreProposal" SET "payload"="payload"::jsonb || '{"position":"STARTS"}'::jsonb
WHERE "kind"='PATTERN' AND NOT ("payload"::jsonb ? 'position');
