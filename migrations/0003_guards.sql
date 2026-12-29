CREATE TABLE booking_checks(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,
 valid INTEGER NOT NULL CHECK(valid=1),PRIMARY KEY(organization_id,id));
CREATE TRIGGER clear_check AFTER INSERT ON booking_checks BEGIN
 DELETE FROM booking_checks WHERE organization_id=NEW.organization_id AND id=NEW.id;
END;
CREATE INDEX slots_appointment ON slots(organization_id,appointment);
CREATE INDEX tasks_target ON tasks(organization_id,kind,target,state);
ALTER TABLE tasks ADD COLUMN lease TEXT;
ALTER TABLE runs ADD COLUMN acknowledged INTEGER DEFAULT 0;
