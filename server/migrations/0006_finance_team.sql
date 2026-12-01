-- Finance Team features. Plain ADD COLUMNs: existing rows are not copied or dropped.
-- Teams are stored as text, so the new 'finance' team needs no change here.

-- Default observers per assignee (Finance Team), JSON array of user ids.
ALTER TABLE "users" ADD COLUMN "default_observer_ids" TEXT;

-- Recurring tasks.
ALTER TABLE "tasks" ADD COLUMN "recurrence" TEXT;
ALTER TABLE "tasks" ADD COLUMN "recurrence_parent_id" TEXT;
ALTER TABLE "tasks" ADD COLUMN "recurrence_last_date" TEXT;
CREATE INDEX "tasks_recurrence_parent_id_idx" ON "tasks"("recurrence_parent_id");
