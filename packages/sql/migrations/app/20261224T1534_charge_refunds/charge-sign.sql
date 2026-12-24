ALTER TABLE public."CreditStatementCharge"
	DROP CONSTRAINT "CreditStatementCharge_amount_positive",
	ADD CONSTRAINT "CreditStatementCharge_amount_sign"
		CHECK (CASE WHEN "refundedChargeId" IS NULL THEN amount > 0 ELSE amount < 0 END);
