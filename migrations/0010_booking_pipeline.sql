-- Keep bookings tied to the originating channel, including after manual edits.
ALTER TABLE appointments ADD COLUMN conversation TEXT;
ALTER TABLE appointments ADD COLUMN retired_calendars TEXT NOT NULL DEFAULT '[]';
ALTER TABLE leads ADD COLUMN appointment TEXT;
ALTER TABLE leads ADD COLUMN booking_stage TEXT;
CREATE INDEX booking_threads ON appointments(organization_id,conversation,status,start);
CREATE INDEX conversation_contacts ON conversations(organization_id,contact);

-- Do not guess a channel for contacts with multiple conversations.
UPDATE appointments AS a SET conversation=(
 SELECT min(c.id) FROM conversations c WHERE c.organization_id=a.organization_id AND c.contact=a.contact
 HAVING count(*)=1
);
UPDATE leads AS l SET appointment=(
 SELECT a.id FROM appointments a WHERE a.organization_id=l.organization_id AND a.conversation=l.id
 ORDER BY a.status='reserved' DESC,a.created DESC,a.rowid DESC LIMIT 1
);
UPDATE leads AS l SET booking_stage=(
 SELECT CASE a.status WHEN 'reserved' THEN 'Agendado' WHEN 'cancelled' THEN 'Cancelado' END
 FROM appointments a WHERE a.organization_id=l.organization_id AND a.id=l.appointment
) WHERE appointment IS NOT NULL;
UPDATE leads SET stage=booking_stage WHERE stage IN ('Novo','Qualificado') AND booking_stage IS NOT NULL;
