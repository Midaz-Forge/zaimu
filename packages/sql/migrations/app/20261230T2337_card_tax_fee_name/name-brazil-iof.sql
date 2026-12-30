-- Banks title the same tax differently; the seeded rule gives it one name. A rule whose pattern was changed is left to the admin.
UPDATE public."CardTaxRule" SET "feeName"='IOF',"updatedAt"=now()
WHERE "countryCode"='BR' AND "currency"='BRL' AND "code"='IOF_INTERNATIONAL' AND "descriptionPattern"='\biof\b' AND "feeName" IS NULL;
