-- Brazil levies IOF on international credit card purchases; other countries have no equivalent rule.
INSERT INTO public."CardTaxRule" ("id","countryCode","currency","code","name","ratePercent","descriptionPattern","exclusionPattern","isActive","createdAt","updatedAt")
VALUES ('card-tax-rule-br-iof-international','BR','BRL','IOF_INTERNATIONAL','IOF de compra internacional',3.5,'\biof\b','\b(parcel|rotativ|diari|adicional|juros|mora|multa|tarifa)\w*',true,now(),now())
ON CONFLICT ("countryCode","currency","code") DO NOTHING;
