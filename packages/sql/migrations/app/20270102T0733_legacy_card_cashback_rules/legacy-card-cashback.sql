CREATE OR REPLACE FUNCTION public.zaimu_legacy_card_rules(rules jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $fn$
SELECT CASE
  WHEN jsonb_typeof(rules) = 'object'
    AND jsonb_typeof(rules -> 'cashback') = 'object'
    AND rules -> 'cashback' ->> 'kind' = 'CASHBACK'
  THEN
    (rules - 'cashback')
    || jsonb_build_object('cashback', NULL)
    || jsonb_build_object('cashbackRules',
      CASE WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(rules -> 'cashbackRules') = 'array' THEN rules -> 'cashbackRules' ELSE '[]'::jsonb END
        ) existing WHERE existing ->> 'id' = 'institution-cashback'
      ) THEN CASE WHEN jsonb_typeof(rules -> 'cashbackRules') = 'array' THEN rules -> 'cashbackRules' ELSE '[]'::jsonb END
      ELSE CASE WHEN jsonb_typeof(rules -> 'cashbackRules') = 'array' THEN rules -> 'cashbackRules' ELSE '[]'::jsonb END
        || jsonb_build_array(
          jsonb_build_object(
            'cumulative', false,
            'destinationType', 'REWARDS',
            'estimatedDays', NULL,
            'id', 'institution-cashback',
            'name', 'Cashback padrão',
            'paymentScope', 'INSTITUTION_CARD',
            'rate', rules -> 'cashback' -> 'rate',
            'stores', '[]'::jsonb
          )
          || CASE WHEN jsonb_typeof(rules -> 'cashback' -> 'assetCode') = 'string'
              THEN jsonb_build_object('assetCode', rules -> 'cashback' -> 'assetCode') ELSE '{}'::jsonb END
          || CASE WHEN jsonb_typeof(rules -> 'cashback' -> 'internationalRate') = 'number'
              THEN jsonb_build_object('internationalRate', rules -> 'cashback' -> 'internationalRate') ELSE '{}'::jsonb END
        )
      END)
    || CASE
      WHEN jsonb_typeof(rules -> 'cashbackYield') = 'object' THEN '{}'::jsonb
      WHEN rules -> 'cashback' ->> 'yieldPeriod' IN ('MONTHLY','YEARLY')
        AND COALESCE(
          (rules -> 'cashback' ->> 'yieldFixedRate')::numeric,
          CASE WHEN rules -> 'cashback' ->> 'yieldReferenceRate' IS NOT NULL
            AND rules -> 'cashback' ->> 'yieldReferencePercentage' IS NOT NULL
            THEN (rules -> 'cashback' ->> 'yieldReferenceRate')::numeric
              * (rules -> 'cashback' ->> 'yieldReferencePercentage')::numeric / 100
          END
        ) > 0
      THEN jsonb_build_object('cashbackYield', jsonb_build_object(
        'fixedRate',
        COALESCE(
          (rules -> 'cashback' ->> 'yieldFixedRate')::numeric,
          (rules -> 'cashback' ->> 'yieldReferenceRate')::numeric
            * (rules -> 'cashback' ->> 'yieldReferencePercentage')::numeric / 100
        ),
        'period', rules -> 'cashback' ->> 'yieldPeriod'
      ))
      ELSE '{}'::jsonb
    END
  ELSE rules
END
$fn$;

UPDATE "public"."FinancialInstitution"
SET "creditCardRules" = public.zaimu_legacy_card_rules("creditCardRules"::jsonb)::json
WHERE jsonb_typeof("creditCardRules"::jsonb -> 'cashback') = 'object'
  AND "creditCardRules"::jsonb -> 'cashback' ->> 'kind' = 'CASHBACK';

UPDATE "public"."FinancialInstitutionProfile"
SET "creditCardRules" = public.zaimu_legacy_card_rules("creditCardRules"::jsonb)::json
WHERE jsonb_typeof("creditCardRules"::jsonb -> 'cashback') = 'object'
  AND "creditCardRules"::jsonb -> 'cashback' ->> 'kind' = 'CASHBACK';

UPDATE "public"."FinancialAccount"
SET "transferredProfileContext" = jsonb_set(
  "transferredProfileContext"::jsonb,
  '{cardRulesProfiles}',
  (
    SELECT jsonb_agg(
      CASE WHEN profile -> 'creditCardRules' -> 'cashback' ->> 'kind' = 'CASHBACK'
        THEN jsonb_set(profile, '{creditCardRules}', public.zaimu_legacy_card_rules(profile -> 'creditCardRules'))
        ELSE profile END
      ORDER BY position
    )
    FROM jsonb_array_elements("transferredProfileContext"::jsonb -> 'cardRulesProfiles')
      WITH ORDINALITY entry(profile, position)
  )
)::json
WHERE jsonb_typeof("transferredProfileContext"::jsonb -> 'cardRulesProfiles') = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements("transferredProfileContext"::jsonb -> 'cardRulesProfiles') profile
    WHERE profile -> 'creditCardRules' -> 'cashback' ->> 'kind' = 'CASHBACK'
  );

UPDATE "public"."FinancialInstitutionProposal"
SET "payload" = jsonb_set(
  jsonb_set(
    jsonb_set(
      "payload"::jsonb,
      '{creditCardRules}',
      public.zaimu_legacy_card_rules("payload"::jsonb -> 'creditCardRules'),
      false
    ),
    '{rules}',
    public.zaimu_legacy_card_rules("payload"::jsonb -> 'rules'),
    false
  ),
  '{profiles}',
  COALESCE((
    SELECT jsonb_agg(
      CASE WHEN profile -> 'creditCardRules' -> 'cashback' ->> 'kind' = 'CASHBACK'
        THEN jsonb_set(profile, '{creditCardRules}', public.zaimu_legacy_card_rules(profile -> 'creditCardRules'))
        ELSE profile END
      ORDER BY position
    )
    FROM jsonb_array_elements("payload"::jsonb -> 'profiles') WITH ORDINALITY entry(profile, position)
  ), '[]'::jsonb),
  false
)::json
WHERE jsonb_typeof("payload"::jsonb) = 'object'
  AND (
    "payload"::jsonb -> 'creditCardRules' -> 'cashback' ->> 'kind' = 'CASHBACK'
    OR "payload"::jsonb -> 'rules' -> 'cashback' ->> 'kind' = 'CASHBACK'
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE("payload"::jsonb -> 'profiles', '[]'::jsonb)) profile
      WHERE profile -> 'creditCardRules' -> 'cashback' ->> 'kind' = 'CASHBACK'
    )
  );

DROP FUNCTION public.zaimu_legacy_card_rules(jsonb);
