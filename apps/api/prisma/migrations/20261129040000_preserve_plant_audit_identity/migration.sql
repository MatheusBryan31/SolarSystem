BEGIN;

-- plant_id continua sendo o identificador histórico, inclusive para leitores antigos.
ALTER TABLE "plant_audit_events" ADD COLUMN "live_plant_id" TEXT;
UPDATE "plant_audit_events" SET "live_plant_id" = "plant_id";
CREATE INDEX "plant_audit_events_live_plant_id_idx" ON "plant_audit_events" ("live_plant_id");
ALTER TABLE "plant_audit_events"
  ADD CONSTRAINT "plant_audit_events_live_plant_id_fkey" FOREIGN KEY ("live_plant_id")
    REFERENCES "plants" ("id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- Também atende gravadores anteriores, que informam apenas plant_id.
CREATE FUNCTION "preserve_plant_audit_identity"() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.live_plant_id IS NOT NULL AND NEW.live_plant_id IS DISTINCT FROM NEW.plant_id THEN
      RAISE EXCEPTION 'Vínculo de auditoria incompatível' USING ERRCODE = '23514';
    END IF;
    NEW.live_plant_id := NEW.plant_id;
  ELSIF NEW.plant_id IS DISTINCT FROM OLD.plant_id THEN
    RAISE EXCEPTION 'Identificador histórico da usina é imutável' USING ERRCODE = '23514';
  ELSIF NEW.live_plant_id IS DISTINCT FROM OLD.live_plant_id THEN
    IF NEW.live_plant_id IS NOT NULL OR EXISTS (SELECT 1 FROM "plants" WHERE id = OLD.live_plant_id) THEN
      RAISE EXCEPTION 'Vínculo da auditoria só pode ser liberado pela exclusão da usina' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "plant_audit_identity_guard"
BEFORE INSERT OR UPDATE OF "plant_id", "live_plant_id" ON "plant_audit_events"
FOR EACH ROW EXECUTE FUNCTION "preserve_plant_audit_identity"();

ALTER TABLE "plant_audit_events" DROP CONSTRAINT "plant_audit_events_plant_id_fkey";
COMMIT;
