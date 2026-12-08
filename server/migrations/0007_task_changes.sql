-- Changes-only sync: records which task changed at which version, so browsers can
-- fetch just the tasks changed since their last sync instead of the whole list.
-- Adds one table and extends the existing triggers. No existing rows are changed.

CREATE TABLE "task_changes" (
    "task_id" TEXT NOT NULL PRIMARY KEY,
    "seq" INTEGER NOT NULL,
    "deleted" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "task_changes_seq_idx" ON "task_changes"("seq");

-- The task itself (replaces the version-only triggers from 0003).
DROP TRIGGER IF EXISTS "tasks_version_insert";
CREATE TRIGGER "tasks_version_insert" AFTER INSERT ON "tasks"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), 0);
END;

DROP TRIGGER IF EXISTS "tasks_version_update";
CREATE TRIGGER "tasks_version_update" AFTER UPDATE ON "tasks"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), 0);
END;

DROP TRIGGER IF EXISTS "tasks_version_delete";
CREATE TRIGGER "tasks_version_delete" AFTER DELETE ON "tasks"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), 1);
END;

-- Things shown on the task list (comment and attachment counts, latest comment,
-- people). When the task itself is being deleted, mark it deleted.
CREATE TRIGGER "comments_task_changes_insert" AFTER INSERT ON "comments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "comments_task_changes_update" AFTER UPDATE ON "comments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "comments_task_changes_delete" AFTER DELETE ON "comments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = OLD."task_id"));
END;

CREATE TRIGGER "attachments_task_changes_insert" AFTER INSERT ON "attachments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "attachments_task_changes_update" AFTER UPDATE ON "attachments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "attachments_task_changes_delete" AFTER DELETE ON "attachments"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = OLD."task_id"));
END;

CREATE TRIGGER "task_assignees_task_changes_insert" AFTER INSERT ON "task_assignees"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "task_assignees_task_changes_delete" AFTER DELETE ON "task_assignees"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = OLD."task_id"));
END;

CREATE TRIGGER "task_observers_task_changes_insert" AFTER INSERT ON "task_observers"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "task_observers_task_changes_delete" AFTER DELETE ON "task_observers"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = OLD."task_id"));
END;

CREATE TRIGGER "task_participants_task_changes_insert" AFTER INSERT ON "task_participants"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (NEW."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = NEW."task_id"));
END;

CREATE TRIGGER "task_participants_task_changes_delete" AFTER DELETE ON "task_participants"
BEGIN
    UPDATE "app_meta" SET "value" = "value" + 1 WHERE "key" = 'tasks_version';
    INSERT OR REPLACE INTO "task_changes" ("task_id", "seq", "deleted")
    VALUES (OLD."task_id", (SELECT "value" FROM "app_meta" WHERE "key" = 'tasks_version'), NOT EXISTS (SELECT 1 FROM "tasks" WHERE "id" = OLD."task_id"));
END;
