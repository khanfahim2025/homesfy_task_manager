import { z } from 'zod';

const MAX_COMMENT_FILES = 10;

export const createCommentSchema = z
  .object({
    body: z.string().trim().max(10000).default(''),
    /** Images or videos already uploaded to S3 via POST /attachments/uploads. */
    attachments: z
      .array(
        z.object({
          storedName: z.string(),
          name: z.string().trim().min(1).max(255),
          type: z.string().trim().max(150).default('application/octet-stream'),
        })
      )
      .max(MAX_COMMENT_FILES)
      .default([]),
  })
  .refine((c) => c.body.length > 0 || c.attachments.length > 0, {
    message: 'Comment cannot be empty',
    path: ['body'],
  });
