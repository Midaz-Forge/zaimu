DO $$
BEGIN
  -- Payments backed by a generated expense were hidden from the listings.
  UPDATE "public"."Transaction" t SET "isHidden"=false, "updatedAt"=now()
  WHERE t."isHidden" AND t."description" LIKE 'Pagamento de empréstimo - %'
    AND EXISTS (SELECT 1 FROM "public"."LoanPayment" p WHERE p."transactionId"=t."id");

  -- Payments debiting an account without any transaction get the expense they stand for.
  CREATE TEMPORARY TABLE zaimu_loan_payment_expense ON COMMIT DROP AS
  SELECT payment."id" AS "paymentId", payment."loanId", gen_random_uuid()::text AS "transactionId",
    loan."userId", loan."lender", payment."financialAccountId" AS "accountId", payment."paidDate" AS "date",
    COALESCE(payment."accountAmount",payment."totalPaid") AS "amount",
    COALESCE(payment."accountCurrency",payment."currency") AS "currency",
    (SELECT receipt->>'time' FROM jsonb_array_elements(loan."contractBook"::jsonb->'receipts') receipt
      WHERE receipt->>'id'=payment."id") AS "time"
  FROM "public"."LoanPayment" payment JOIN "public"."Loan" loan ON loan."id"=payment."loanId"
  WHERE payment."transactionId" IS NULL AND payment."paidDate" IS NOT NULL
    AND payment."financialAccountId" IS NOT NULL
    AND COALESCE(payment."accountAmount",payment."totalPaid")>0
    -- A reversed payment and its reversal net to zero on the account: neither is listed.
    AND NOT COALESCE(loan."contractBook"::jsonb->'receipts' @> jsonb_build_array(jsonb_build_object('reversesId',payment."id")), false);

  INSERT INTO "public"."Transaction" ("id","userId","type","amount","currency","bookingCurrency","date","time","description","originFinancialAccountId","updatedAt")
  SELECT "transactionId","userId",'EXPENSE',"amount","currency","currency","date","time"::time,
    'Pagamento de empréstimo - ' || "lender","accountId",now()
  FROM zaimu_loan_payment_expense;

  UPDATE "public"."LoanPayment" payment SET "transactionId"=expense."transactionId", "updatedAt"=now()
  FROM zaimu_loan_payment_expense expense WHERE payment."id"=expense."paymentId";

  -- Contracts are rewritten from their receipts, which therefore carry the link too.
  UPDATE "public"."Loan" loan SET "contractBook"=jsonb_set(loan."contractBook"::jsonb, '{receipts}', (
    SELECT jsonb_agg(CASE WHEN expense."transactionId" IS NULL THEN entry.receipt
      ELSE entry.receipt || jsonb_build_object('transactionId',expense."transactionId") END ORDER BY entry.position)
    FROM jsonb_array_elements(loan."contractBook"::jsonb->'receipts') WITH ORDINALITY entry(receipt,position)
    LEFT JOIN zaimu_loan_payment_expense expense ON expense."paymentId"=entry.receipt->>'id'
  ))
  WHERE loan."contractBook" IS NOT NULL
    AND EXISTS (SELECT 1 FROM zaimu_loan_payment_expense expense WHERE expense."loanId"=loan."id");
END $$;
