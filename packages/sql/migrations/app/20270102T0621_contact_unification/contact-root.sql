ALTER TABLE public."Contact" DROP CONSTRAINT IF EXISTS "Contact_status_check",
 ADD CONSTRAINT "Contact_status_check" CHECK ("status" IN ('PENDING','ACCEPTED','DECLINED','REVOKED'));

CREATE UNIQUE INDEX IF NOT EXISTS "Contact_pair_key" ON public."Contact"
 (LEAST("requesterId","recipientId"), GREATEST("requesterId","recipientId"));

CREATE UNIQUE INDEX IF NOT EXISTS "DebtPerson_userId_normalizedName_key" ON public."DebtPerson"
 ("userId","normalizedName") WHERE "contactId" IS NULL;

CREATE OR REPLACE FUNCTION public.zaimu_contact_child_guard()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
 linked record;
 first_id text;
 second_id text;
BEGIN
 IF TG_TABLE_NAME='DebtPerson' THEN
  IF NEW."contactId" IS NULL THEN RETURN NEW; END IF;
  SELECT "requesterId","recipientId" INTO linked FROM public."Contact" WHERE "id"=NEW."contactId";
  IF NOT FOUND OR (linked."requesterId"<>NEW."userId" AND linked."recipientId"<>NEW."userId") THEN
   RAISE EXCEPTION 'Contact does not belong to the debt person user' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='DataShare' THEN
  first_id := NEW."ownerId"; second_id := NEW."recipientId";
 ELSIF TG_TABLE_NAME='DebtConnection' THEN
  first_id := NEW."requesterId"; second_id := NEW."recipientId";
 ELSE
  RAISE EXCEPTION 'zaimu_contact_child_guard: unsupported table %', TG_TABLE_NAME;
 END IF;
 SELECT "requesterId","recipientId" INTO linked FROM public."Contact" WHERE "id"=NEW."contactId";
 IF NOT FOUND OR NOT ((linked."requesterId"=first_id AND linked."recipientId"=second_id)
   OR (linked."requesterId"=second_id AND linked."recipientId"=first_id)) THEN
  RAISE EXCEPTION 'Contact does not match the user pair' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS "zaimu_contact_child_guard" ON public."DataShare";
CREATE TRIGGER "zaimu_contact_child_guard" BEFORE INSERT OR UPDATE ON public."DataShare"
 FOR EACH ROW EXECUTE FUNCTION public.zaimu_contact_child_guard();

DROP TRIGGER IF EXISTS "zaimu_contact_child_guard" ON public."DebtConnection";
CREATE TRIGGER "zaimu_contact_child_guard" BEFORE INSERT OR UPDATE ON public."DebtConnection"
 FOR EACH ROW EXECUTE FUNCTION public.zaimu_contact_child_guard();

DROP TRIGGER IF EXISTS "zaimu_contact_child_guard" ON public."DebtPerson";
CREATE TRIGGER "zaimu_contact_child_guard" BEFORE INSERT OR UPDATE ON public."DebtPerson"
 FOR EACH ROW EXECUTE FUNCTION public.zaimu_contact_child_guard();
