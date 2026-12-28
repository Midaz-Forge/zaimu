-- `20261228T2100_profile_rule_overrides` starts and ends at the contract this migration leaves, so a database
-- that never stopped there skips it. Apply the same data change here unless it is already recorded.
DO $$
DECLARE
  -- What an absent rule meant while a profile replaced the institution's rules as a whole.
  defaults constant jsonb := '{"cardNetwork":null,"cashback":null,"cashbackRules":[],"installmentMode":"PER_MONTH","loan":null,"loanPaymentSameInstitution":false,"transitionMode":"NEXT_CYCLE","workingDueDate":false}';
BEGIN
  -- Not repeatable: a second run would turn inherited rules into explicit ones.
  IF EXISTS (SELECT 1 FROM "prisma"."signatures" WHERE "space"='app' AND 'institutions.profileRuleOverrides.v1'=ANY("invariants")) THEN
    RETURN;
  END IF;
  -- Rules now apply field by field: keep the ones that differ, so the others follow the institution.
  UPDATE "public"."FinancialInstitutionProfile" profile SET "creditCardRules"=(
    SELECT jsonb_object_agg(rule.key,rule.value)
    FROM jsonb_each(defaults || profile."creditCardRules"::jsonb) rule
    WHERE rule.value IS DISTINCT FROM (defaults || CASE WHEN jsonb_typeof(institution."creditCardRules"::jsonb)='object' THEN institution."creditCardRules"::jsonb ELSE '{}'::jsonb END)->rule.key
  )::json
  FROM "public"."FinancialInstitution" institution
  WHERE institution."id"=profile."institutionId" AND jsonb_typeof(profile."creditCardRules"::jsonb)='object';

  -- Profiles archived with a transferred account keep every rule they had, stated explicitly.
  UPDATE "public"."FinancialAccount" account SET "transferredProfileContext"=jsonb_set(account."transferredProfileContext"::jsonb,'{cardRulesProfiles}',(
    SELECT jsonb_agg(CASE WHEN jsonb_typeof(entry.profile->'creditCardRules')='object'
      THEN jsonb_set(entry.profile,'{creditCardRules}',defaults || (entry.profile->'creditCardRules'))
      ELSE entry.profile END ORDER BY entry.position)
    FROM jsonb_array_elements(account."transferredProfileContext"::jsonb->'cardRulesProfiles') WITH ORDINALITY entry(profile,position)
  ))::json
  WHERE jsonb_typeof(account."transferredProfileContext"::jsonb->'cardRulesProfiles')='array'
    AND jsonb_array_length(account."transferredProfileContext"::jsonb->'cardRulesProfiles')>0;
END $$;
