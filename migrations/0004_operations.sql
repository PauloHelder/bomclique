CREATE INDEX sequential_jobs ON pending_jobs(organization_id,conversation,version,kind,state);
CREATE INDEX run_retention ON runs(created) WHERE reply IS NOT NULL;
CREATE INDEX lead_retention ON leads(updated) WHERE memory!='{}';
CREATE TABLE operations(
 organization_id TEXT NOT NULL REFERENCES organizations(id),day TEXT NOT NULL,
 queue_reads INTEGER NOT NULL DEFAULT 0,queries INTEGER NOT NULL DEFAULT 0,upserts INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(organization_id,day));
CREATE TRIGGER count_job_read AFTER UPDATE OF tries ON pending_jobs WHEN NEW.tries>OLD.tries BEGIN
 INSERT INTO operations(organization_id,day,queue_reads) VALUES(NEW.organization_id,date('now'),1)
 ON CONFLICT(organization_id,day) DO UPDATE SET queue_reads=queue_reads+1;
END;
CREATE TRIGGER count_task_read AFTER UPDATE OF tries ON tasks WHEN NEW.tries>OLD.tries BEGIN
 INSERT INTO operations(organization_id,day,queue_reads) VALUES(NEW.organization_id,date('now'),1)
 ON CONFLICT(organization_id,day) DO UPDATE SET queue_reads=queue_reads+1;
END;
CREATE TRIGGER count_vectors AFTER INSERT ON chunks WHEN NEW.model!='lexical-local' BEGIN
 INSERT INTO operations(organization_id,day,upserts) VALUES(NEW.organization_id,date('now'),1)
 ON CONFLICT(organization_id,day) DO UPDATE SET upserts=upserts+1;
END;
CREATE UNIQUE INDEX one_resource_per_calendar ON resources(organization_id,calendar) WHERE calendar!='';
