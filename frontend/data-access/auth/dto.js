import "server-only";

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL
  ? new URL(process.env.NEXT_PUBLIC_API_URL).origin
  : "http://127.0.0.1:5000";

function resolveAvatarUrl(url) {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${API_ORIGIN}${url}`;
}

/**
 * Everything the avatar upload is allowed to hand back.
 *
 * The backend answers `POST /users/avatar` with `{ status, data: { avatarUrl } }`,
 * where `avatarUrl` is the **storage-relative** path it generated
 * (`/uploads/avatar-<ts>-<rand>.png`). Only the resolved URL leaves this module:
 * no file name, no storage layout, no profile id and no raw envelope.
 *
 * `resolveAvatarUrl` is reused rather than reimplemented so the URL the upload
 * returns is resolved by exactly the same rule as the one `mapToProfileDTO` puts on
 * the profile page — one rule for one value. It is equivalent to the inline
 * `${new URL(config.API_BASE_URL).origin}${rawUrl}` it replaces: both read the
 * origin of `NEXT_PUBLIC_API_URL`, and both fall back to `http://127.0.0.1:5000`
 * when it is unset.
 */
export function mapToAvatarDTO(data) {
  return { avatarUrl: resolveAvatarUrl(data?.avatarUrl) };
}

/**
 * Maps raw backend profile data to a clean Frontend DTO.
 */
export function mapToProfileDTO(data) {
  if (!data) return null;
  const user = data || {};

  // Flatten role and permissions
  let roleName = "USER";
  let permissions = [];

  if (user.role) {
    roleName =
      typeof user.role === "string" ? user.role : user.role.name || "USER";
  } else if (user.userRole) {
    roleName =
      typeof user.userRole === "string"
        ? user.userRole
        : user.userRole.name || "USER";
  }

  if (user.permissions && Array.isArray(user.permissions)) {
    permissions = user.permissions.map((p) => {
      const perm = p.permission || p;
      return {
        id: perm.id || "",
        name: perm.name || "",
        description: perm.description || "",
      };
    });
  }

  return {
    id: user.id || data.userId || "",
    name: user.name || "",
    email: user.email || "",
    bio: data.bio || "",
    location: data.location || "",
    website: data.website || "",
    role: roleName,
    // A-1-g: the account may hold several roles at once.
    roles:
      Array.isArray(user.roles) && user.roles.length > 0
        ? [...new Set([...user.roles, roleName])]
        : [roleName],
    permissions: permissions,
    avatarUrl: resolveAvatarUrl(data.avatarUrl),
    mfaEnabled: user.mfaEnabled || false,
    mfaRecoveryPending: user.mfaRecoveryPending || false,
    isActive: user.isActive ?? true,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt || null,
  };
}

/**
 * Generic mapper for activity logs.
 */
export function mapToActivityLogDTO(log) {
  if (!log) return null;
  return {
    id: log.id,
    action: log.action,
    description: log.description,
    metadata: log.metadata || {},
    ipAddress: log.ipAddress,
    userAgent: log.userAgent,
    createdAt: log.createdAt,
  };
}

/**
 * Generic mapper for active sessions.
 */
export function mapToSessionDTO(session) {
  if (!session) return null;
  return {
    id: session.id || "",
    userAgent: session.userAgent || "Unknown Device",
    lastIp: session.lastIp || "Unknown IP",
    isCurrent: session.isCurrent ?? false,
    lastLoginAt: session.lastLoginAt
      ? new Date(session.lastLoginAt).toISOString()
      : null,
    createdAt: session.createdAt
      ? new Date(session.createdAt).toISOString()
      : null,
    expiresAt: session.expiresAt
      ? new Date(session.expiresAt).toISOString()
      : null,
  };
}

/**
 * Generic mapper for Passkeys (WebAuthn).
 */
export function mapToPasskeyDTO(passkey) {
  if (!passkey) return null;
  return {
    id: passkey.id,
    name: passkey.name || "Hardware Key",
    createdAt: passkey.createdAt,
    lastUsedAt: passkey.lastUsedAt,
  };
}

/**
 * The states the invitation acceptance page is allowed to render. Anything the
 * wire sends that is not listed here degrades to `invalid`, so a future backend
 * state can never reach the UI as an unhandled string.
 */
export const INVITATION_STATES = Object.freeze([
  "pending",
  "account_exists",
  "accepted",
  "revoked",
  "expired",
  "invalid",
]);

/**
 * Invitation status, as shown to an invitee holding the link.
 *
 * Only two fields are permitted through: the state and, while the invitation is
 * still actionable, the role label. The invited address, the invitation id and
 * the token digest never leave the backend, and this mapper keeps it that way
 * even if they one day do.
 */
export function mapToInvitationStatusDTO(data) {
  const state = INVITATION_STATES.includes(data?.state)
    ? data.state
    : "invalid";

  return {
    state,
    roleName: typeof data?.roleName === "string" ? data.roleName : null,
  };
}

/**
 * Result of completing an invitation.
 *
 * The backend returns the role name the account was created with; the account
 * id, the address and the token are deliberately absent, so there is nothing
 * here for the UI to leak back to the browser.
 */
export function mapToInvitationAcceptanceDTO(data) {
  return {
    roleName: typeof data?.roleName === "string" ? data.roleName : null,
  };
}

/** The public appeal status reveals only whether the opaque link is usable. */
export function mapToSuspensionAppealStatusDTO(data) {
  return { valid: data?.valid === true };
}

/**
 * The grant is a one-time server-to-server credential. This DTO is consumed by
 * the Server Action solely to write an HttpOnly cookie; it is never rendered.
 */
export function mapToSuspensionAppealGrantDTO(data) {
  return {
    valid: data?.valid === true,
    grantToken:
      data?.valid === true && typeof data?.grantToken === "string"
        ? data.grantToken
        : null,
    expiresAt:
      data?.valid === true && typeof data?.expiresAt === "string"
        ? data.expiresAt
        : null,
  };
}
