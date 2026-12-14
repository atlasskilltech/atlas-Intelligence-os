/**
 * Role access — the ONE rule for "this person may not run or build an agent
 * that belongs to another role".
 *
 * A normal user who tries to open, run, edit, activate or create an agent
 * that belongs to an administrator (or to another role in a portal) is
 * refused with a RoleRequired error. The API returns it as 403 with
 * type "role_required" and `fields.requiredRole`, and the browser shows it
 * as a red "Access required" popup (components/ui/AccessDeniedDialog.js).
 *
 * Plain JS, no server-only imports: tests and the browser read the labels.
 */

export const ROLE_LABELS = Object.freeze({
  admin: "Administrator",
  administrator: "Administrator",
  user: "User",
  teamleader: "Team Leader",
  counselor: "Counsellor",
  counsellor: "Counsellor",
  marketing: "Marketing",
  management: "Management",
});

/** A readable role name ("admin" → "Administrator"); unknown roles are title-cased. */
export function roleLabel(role) {
  const r = String(role || "").trim();
  if (!r) return "Administrator";
  const known = ROLE_LABELS[r.toLowerCase().replace(/[\s_-]+/g, "")];
  if (known) return known;
  return r
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 60);
}

const ACTION_TEXT = {
  open: "open",
  run: "run",
  edit: "change",
  activate: "turn on",
  deactivate: "turn off",
  pause: "pause",
  resume: "resume",
  delete: "delete",
  create: "create",
};

/** The message the red popup shows. Pure. */
export function roleRequiredMessage({ role, action = "run", what = "this agent" } = {}) {
  const label = roleLabel(role);
  const verb = ACTION_TEXT[action] || "use";
  return `You do not have access to ${verb} ${what}. It is available to the ${label} role only. Please request ${label} access from your administrator first.`;
}

export class RoleRequired extends Error {
  /**
   * @param {object} o { role, action?, what?, message? }
   */
  constructor({ role, action = "run", what = "this agent", message = null } = {}) {
    const msg = message || roleRequiredMessage({ role, action, what });
    super(msg);
    this.publicMessage = msg;
    this.status = 403;
    this.type = "role_required";
    this.fields = { requiredRole: roleLabel(role), action };
  }
}

/** True for a person who may use every agent (an administrator). */
export const isAdminRole = (role) => String(role || "").toLowerCase() === "admin";

/**
 * Whether `actor` may act on something owned by a person with `ownerRole`.
 * Administrators may act on anything. Anyone else is refused when the owner
 * is an administrator or holds a different role. Pure.
 */
export function mayActOnRole(actor, ownerRole) {
  if (isAdminRole(actor?.role)) return true;
  if (!ownerRole) return true;
  if (isAdminRole(ownerRole)) return false;
  return String(ownerRole).toLowerCase() === String(actor?.role || "").toLowerCase();
}
