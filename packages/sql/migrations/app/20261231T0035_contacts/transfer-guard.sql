-- A transfer to or from an associated person creates that person's side without an account. Until they choose one,
-- whoever registered the transfer may still create, correct and remove it; nothing else of theirs is reachable.
CREATE OR REPLACE FUNCTION public.zaimu_awaiting_transfer_write_allowed(viewer text, record jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE AS $function$
BEGIN
 RETURN record->>'type'='TRANSFER'
  AND record->>'awaitingAccountSide' IN ('ORIGIN','DESTINATION')
  AND record->>'linkedByUserId'=viewer AND record->>'counterpartUserId'=viewer
  AND record->>'originFinancialAccountId' IS NULL AND record->>'destinationFinancialAccountId' IS NULL
  AND record->>'paymentCreditCardId' IS NULL AND record->>'recurrenceId' IS NULL
  AND EXISTS(SELECT 1 FROM public."Contact" contact WHERE contact."status"='ACCEPTED'
   AND ((contact."requesterId"=viewer AND contact."recipientId"=record->>'userId')
     OR (contact."recipientId"=viewer AND contact."requesterId"=record->>'userId')));
END $function$;

-- Editors may create, change and remove owned rows only inside an EDIT rule, before and after the change.
CREATE OR REPLACE FUNCTION public.zaimu_shared_write_allowed(viewer text, entity text, record jsonb, old_record jsonb)
RETURNS boolean LANGUAGE sql STABLE AS $function$
 SELECT (COALESCE(public.zaimu_shared_access(viewer, entity, record), false)
   AND (old_record IS NULL OR COALESCE(public.zaimu_shared_access(viewer, entity, old_record), false)))
  OR (entity='Transaction' AND COALESCE(public.zaimu_awaiting_transfer_write_allowed(viewer, record), false)
   AND (old_record IS NULL OR COALESCE(public.zaimu_awaiting_transfer_write_allowed(viewer, old_record), false)))
  OR (entity='TagAssignment' AND old_record IS NULL AND record->>'entityType'='TRANSACTION' AND EXISTS(
   SELECT 1 FROM public."Transaction" parent WHERE parent."id"=record->>'entityId'
    AND public.zaimu_awaiting_transfer_write_allowed(viewer, to_jsonb(parent))))
$function$;
