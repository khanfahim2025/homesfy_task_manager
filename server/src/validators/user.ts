import { z } from 'zod';
import { TEAMS } from './task';

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(1, 'Name is required'),
  role: z.enum(['super_admin', 'admin', 'manager', 'member']).optional(),
  team: z.enum(TEAMS).optional(),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(1).optional(),
  role: z.enum(['super_admin', 'admin', 'manager', 'member']).optional(),
  team: z.enum(TEAMS).optional(),
  isActive: z.boolean().optional(),
});
