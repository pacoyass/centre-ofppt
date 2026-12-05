import { z } from 'zod';

export const toggleUserStatusSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'User ID is required'),
  }),
});

export const updateUserPlatformRoleSchema = z.object({
  body: z.object({
    roleId: z.string().min(1, 'Role ID is required'),
  }),
  params: z.object({
    id: z.string().min(1, 'User ID is required'),
  }),
});

export const deleteUserSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'User ID is required'),
  }),
});

/**
 * Both reminder routes address one account and carry no body: the operation is
 * fully described by the path and the authenticated actor.
 */
export const reminderDispatchSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'User ID is required'),
  }),
});

export const createRoleSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(2, 'Role name must be at least 2 characters')
      .max(50, 'Role name must be at most 50 characters')
      .regex(/^[A-Z_]+$/, 'Role name must be uppercase with underscores only'),
    description: z.string().max(255).optional(),
  }),
});

export const updateRoleSchema = z.object({
  body: z
    .object({
      name: z
        .string()
        .min(2)
        .max(50)
        .regex(/^[A-Z_]+$/)
        .optional(),
      description: z.string().max(255).optional(),
      permissionIds: z.array(z.string().min(1)).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
  params: z.object({
    roleId: z.string().min(1, 'Role ID is required'),
  }),
});

export const deleteRoleSchema = z.object({
  params: z.object({
    roleId: z.string().min(1, 'Role ID is required'),
  }),
});

export const assignPermissionSchema = z.object({
  body: z.object({
    permissionId: z.string().min(1, 'Permission ID is required'),
  }),
  params: z.object({
    roleId: z.string().min(1, 'Role ID is required'),
  }),
});

export const revokePermissionSchema = z.object({
  params: z.object({
    roleId: z.string().min(1, 'Role ID is required'),
    permissionId: z.string().min(1, 'Permission ID is required'),
  }),
});

export const createPermissionSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(2, 'Permission name must be at least 2 characters')
      .max(100)
      .regex(
        /^[a-z_:.]+$/,
        'Permission name must be lowercase with underscores, colons, or dots',
      ),
    description: z.string().max(255).optional(),
  }),
});

export const deletePermissionSchema = z.object({
  params: z.object({
    permissionId: z.string().min(1, 'Permission ID is required'),
  }),
});

export const addToBlacklistSchema = z.object({
  body: z.object({
    value: z.string().min(1, 'Blacklist value is required'),
    // Must match the types SecurityService.checkBlacklist actually queries
    // (IP / FINGERPRINT / EMAIL_PATTERN) or entries can never block anything.
    type: z
      .enum(['IP', 'FINGERPRINT', 'EMAIL_PATTERN'], {
        errorMap: () => ({
          message: 'Type must be IP, FINGERPRINT, or EMAIL_PATTERN',
        }),
      })
      .optional(),
    reason: z.string().max(500).optional(),
    // Optional expiry forwarded to SecurityService.addToBlacklist
    expiresAt: z.string().datetime().optional().nullable(),
  }),
});

export const removeFromBlacklistSchema = z.object({
  params: z.object({
    value: z.string().min(1, 'Blacklist value is required'),
  }),
});
