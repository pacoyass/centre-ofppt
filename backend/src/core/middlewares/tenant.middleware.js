/**
 * Organization / Tenant Middleware
 *
 * This file is a clean extension point for multi-tenant features.
 * In the base starter it is a no-op — all middleware pass through immediately.
 *
 * When you add multi-tenancy to a future project:
 *   1. Add an Organization model to the Prisma schema with fields like
 *      `id`, `name`, `slug`, `plan`, `isActive`.
 *   2. Add `organizationId` to the User model as an optional relation.
 *   3. Implement `resolveOrganization` below to read an org identifier from
 *      headers (`x-org-id` or `x-org-slug`) or a subdomain, query the DB,
 *      and attach the org to `req.organization`.
 *   4. Use `requireOrganization` on routes that must have a tenant context
 *      (e.g., dashboard, billing, team management).
 *   5. Use `requireTenantPermission` for tenant-scoped RBAC checks.
 *   6. Wire `resolveOrganization` into the main Express app in `index.js`
 *      as `app.use(resolveOrganization)` after authentication so every
 *      authenticated route gets the tenant context.
 *
 * Dependency: `core/middlewares/cache.middleware.js` already references
 * `req.tenant?.id` — once implemented, tenant-scoped caching will work
 * automatically.
 */

/**
 * Resolves the organization context for the current request.
 * Extend this to read `x-org-id` or a subdomain and attach `req.organization`.
 *
 * Example implementation:
 * ```
 * export const resolveOrganization = async (req, res, next) => {
 *   const orgId = req.headers["x-org-id"];
 *   if (!orgId) return next();
 *   const org = await prisma.organization.findUnique({ where: { id: orgId } });
 *   if (org) req.organization = org;
 *   next();
 * };
 * ```
 */
export const resolveOrganization = (_req, _res, next) => next();

/**
 * Guards a route that requires an active organization context.
 * Extend this to throw if `req.organization` is not set.
 *
 * Example implementation:
 * ```
 * export const requireOrganization = (req, res, next) => {
 *   if (!req.organization) throw new ForbiddenError("Organization context required");
 *   next();
 * };
 * ```
 */
export const requireOrganization = (_req, _res, next) => next();

/**
 * Guards a route that requires a tenant-scoped permission.
 * Extend this to check `req.user.tenantPermissions` once implemented.
 *
 * @param {string} _permission - The permission name to check (future use)
 *
 * Example implementation:
 * ```
 * export const requireTenantPermission = (permission) => (req, res, next) => {
 *   if (!req.organization) throw new ForbiddenError("Organization context required");
 *   const hasPermission = await prisma.orgMember.findFirst({
 *     where: { userId: req.user.userId, orgId: req.organization.id, role: { permissions: { some: { name: permission } } } },
 *   });
 *   if (!hasPermission) throw new ForbiddenError(`Missing permission: ${permission}`);
 *   next();
 * };
 * ```
 */
export const requireTenantPermission = (_permission) => (_req, _res, next) =>
  next();
