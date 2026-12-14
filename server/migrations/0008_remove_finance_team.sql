-- Remove the Finance Team. It now runs as its own task manager on a separate
-- Cloudflare account, so its people, tasks and Finance-only columns go.
--
-- Deleted: every Finance user, every Finance task, and anything a Finance user
-- wrote (tasks they created, their comments and uploads). On other teams' tasks
-- Finance users are only taken off (assignee/observer/participant). A project a
-- Finance user created that other teams still use is handed to the first main admin.
-- Deleting tasks fires the 0007 triggers, so open browsers drop them on next sync.

-- Tasks: Finance tasks, and any task a Finance user created. Their comments,
-- attachments, people links and score events cascade.
DELETE FROM "tasks"
WHERE "team" = 'finance'
   OR "created_by" IN (SELECT "id" FROM "users" WHERE "team" = 'finance');

-- Legacy single-assignee column (ON DELETE RESTRICT).
UPDATE "tasks" SET "assigned_to" = NULL
WHERE "assigned_to" IN (SELECT "id" FROM "users" WHERE "team" = 'finance');

-- Their comments and uploads on other teams' tasks (ON DELETE RESTRICT).
DELETE FROM "comments" WHERE "user_id" IN (SELECT "id" FROM "users" WHERE "team" = 'finance');
DELETE FROM "attachments" WHERE "uploaded_by" IN (SELECT "id" FROM "users" WHERE "team" = 'finance');

-- Projects they created (ON DELETE RESTRICT): drop the empty ones, hand over the rest.
DELETE FROM "projects"
WHERE "created_by" IN (SELECT "id" FROM "users" WHERE "team" = 'finance')
  AND NOT EXISTS (SELECT 1 FROM "tasks" WHERE "tasks"."project_id" = "projects"."id");
UPDATE "projects"
SET "created_by" = (
  SELECT "id" FROM "users" WHERE "role" = 'super_admin' AND "team" != 'finance' ORDER BY "created_at" LIMIT 1
)
WHERE "created_by" IN (SELECT "id" FROM "users" WHERE "team" = 'finance');

-- The people. Login tokens, observer/assignee/participant rows and score events cascade.
DELETE FROM "users" WHERE "team" = 'finance';

-- Finance-only columns from 0006.
DROP INDEX IF EXISTS "tasks_recurrence_parent_id_idx";
ALTER TABLE "tasks" DROP COLUMN "recurrence";
ALTER TABLE "tasks" DROP COLUMN "recurrence_parent_id";
ALTER TABLE "tasks" DROP COLUMN "recurrence_last_date";
ALTER TABLE "users" DROP COLUMN "default_observer_ids";
