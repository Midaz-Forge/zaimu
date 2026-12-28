-- These columns were filled with the default even when nobody informed the rule, so a value equal to it proves
-- nothing: it goes back to "follows the default" (null), which behaves the same. Other values stay as known rules.
UPDATE public."FinancialInstitution" SET
  "accountTypes" = CASE WHEN cardinality("accountTypes") > 0 THEN "accountTypes" END,
  "creditInstallmentRemainderOnFirst" = NULLIF("creditInstallmentRemainderOnFirst", false),
  "creditStatementClosingInclusive" = NULLIF("creditStatementClosingInclusive", false)
WHERE cardinality("accountTypes") = 0
   OR "creditInstallmentRemainderOnFirst" = false
   OR "creditStatementClosingInclusive" = false;
