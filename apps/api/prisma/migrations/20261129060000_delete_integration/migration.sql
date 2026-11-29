BEGIN;

-- Mantém o histórico de alertas imutável. Existem duas exceções, ambas limitadas a uma
-- única transação auditada: a exclusão completa de uma usina (já existente) e a exclusão
-- completa de uma integração, que remove também os alertas ligados a ela.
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
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM alerts a JOIN security_audit_events audit
      ON audit.entity_id = a.integration_id AND audit.entity_type = 'integrations'
    WHERE a.id = OLD.alert_id
      AND a.integration_id = nullif(current_setting('solarsystem.deleting_integration_id', true), '')
      AND audit.action = 'INTEGRATION_DELETED' AND audit.actor_role = 'ADMIN'
      AND audit.xmin::text = pg_current_xact_id()::text
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Histórico de alertas é imutável' USING ERRCODE='23514';
END;
$$;

COMMIT;
