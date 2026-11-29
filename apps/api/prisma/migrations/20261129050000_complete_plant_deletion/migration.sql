BEGIN;

-- Colunas opcionais: eventos existentes permanecem intactos.
ALTER TABLE "security_audit_events" ADD COLUMN "plant_name" TEXT;
ALTER TABLE "security_audit_events" ADD COLUMN "actor_role" "Role";

-- Somente a identidade remota; sem cadastro, telemetria ou FK para Plant.
CREATE TABLE "plant_sync_exclusions" (
  "integration_id" TEXT NOT NULL,
  "external_id" TEXT NOT NULL,
  CONSTRAINT "plant_sync_exclusions_pkey" PRIMARY KEY ("integration_id", "external_id"),
  CONSTRAINT "plant_sync_exclusions_integration_id_fkey" FOREIGN KEY ("integration_id")
    REFERENCES "integrations" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Mantém imutabilidade fora da exclusão completa, auditada na mesma transação.
CREATE OR REPLACE FUNCTION alert_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM alerts a JOIN security_audit_events audit
      ON audit.entity_id = a.plant_id AND audit.entity_type = 'plants'
    WHERE a.id = OLD.alert_id
      AND a.plant_id = nullif(current_setting('solarsystem.deleting_plant_id', true), '')
      AND audit.action = 'PLANT_DELETED' AND audit.actor_role IN ('ADMIN', 'OPERATOR')
      AND audit.xmin::text = pg_current_xact_id()::text
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Histórico de alertas é imutável' USING ERRCODE='23514';
END;
$$;

COMMIT;
