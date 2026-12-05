import { z } from 'zod';

export const updateUserRoleSchema = z.object({
  body: z.object({
    // Controllers and clients send the role's UUID (roleId); the AdminService
    // resolves it against user_roles. Accept a name alias too for convenience.
    roleId: z.string().min(1, 'Role ID is required').optional(),
    role: z
      .enum(['USER', 'ADMIN', 'TEACHER', 'SUPERADMIN'], {
        errorMap: () => ({
          message: 'Role must be USER, ADMIN, TEACHER, or SUPERADMIN',
        }),
      })
      .optional(),
  }),
  params: z.object({
    userId: z.string().min(1, 'User ID is required'),
  }),
});

// A-1-g: additive multi-role assignment. `roleId` wins when both are sent.
export const assignUserRoleSchema = z.object({
  body: z.object({
    roleId: z.string().min(1, 'Role ID is required').optional(),
    role: z
      .enum(['USER', 'ADMIN', 'TEACHER', 'SUPERADMIN'], {
        errorMap: () => ({
          message: 'Role must be USER, ADMIN, TEACHER, or SUPERADMIN',
        }),
      })
      .optional(),
  }),
  params: z.object({
    userId: z.string().min(1, 'User ID is required'),
  }),
});

export const removeUserRoleSchema = z.object({
  params: z.object({
    userId: z.string().min(1, 'User ID is required'),
    roleId: z.string().min(1, 'Role ID is required'),
  }),
});

export const updateMemberSchema = z.object({
  body: z
    .object({
      name: z.string().min(1).max(100).optional(),
      email: z.string().email().optional(),
      isActive: z.boolean().optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field (name, email, isActive) must be provided',
    }),
  params: z.object({
    userId: z.string().min(1, 'User ID is required'),
  }),
});

export const removeMemberSchema = z.object({
  params: z.object({
    userId: z.string().min(1, 'User ID is required'),
  }),
});

export const createInvitationSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
    roleId: z.string().min(1, 'Role ID is required'),
    redirectTo: z.string().optional(),
  }),
});

export const revokeInvitationSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'Invitation ID is required'),
  }),
});
