-- Images and videos posted with a comment. Null for the task's own attachments.
-- ADD COLUMN instead of Prisma's table rebuild: no existing rows are copied or dropped.
ALTER TABLE "attachments" ADD COLUMN "comment_id" TEXT REFERENCES "comments" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "attachments_comment_id_idx" ON "attachments"("comment_id");
