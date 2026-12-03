export const AUDIT_ACTIONS = [
  "auth.login.success",
  "auth.login.failure",
  "auth.logout",
  "auth.force_signout",
  "auth.password.reset",
  "auth.password.change",
  "auth.passkey.login",
  "passkey.registered",
  "passkey.renamed",
  "passkey.removed",
  "org.role.changed",
  "team.role.changed",
  "user.created",
  "user.deactivated",
  "user.reactivated",
  "export.system_data",
  "export.audit_logs",
  "export.analytics_csv",
  "system.settings.updated",
  "backup.created",
  "backup.verified",
  "backup.downloaded",
  "backup.restored",
  "backup.pruned",
  "danger.action.executed",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number] | (string & {});

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "auth.login.success": "Signed in",
  "auth.login.failure": "Failed sign-in",
  "auth.logout": "Signed out",
  "auth.force_signout": "Forced sign-out",
  "auth.password.reset": "Reset password",
  "auth.password.change": "Changed password",
  "auth.passkey.login": "Signed in with passkey",
  "passkey.registered": "Added passkey",
  "passkey.renamed": "Renamed passkey",
  "passkey.removed": "Removed passkey",
  "org.role.changed": "Changed org role",
  "team.role.changed": "Changed team role",
  "user.created": "Created user",
  "user.deactivated": "Deactivated user",
  "user.reactivated": "Reactivated user",
  "export.system_data": "Exported workspace data",
  "export.audit_logs": "Exported audit log",
  "export.analytics_csv": "Exported analytics CSV",
  "system.settings.updated": "Updated settings",
  "backup.created": "Created backup",
  "backup.verified": "Verified backup",
  "backup.downloaded": "Downloaded backup",
  "backup.restored": "Restored backup",
  "backup.pruned": "Pruned old backups",
  "danger.action.executed": "Ran danger-zone action",
};

export function getAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] || action.replace(/\./g, " ");
}

const TARGET_TYPE_LABELS: Record<string, string> = {
  session: "Session",
  user: "User",
  org: "Organization",
  team: "Team",
  passkey: "Passkey",
  system_settings: "Settings",
  backup_job: "Backup",
  export: "Export",
};

export function formatAuditTarget(
  targetType: string | null,
  targetId: string | null
): string {
  if (!targetType && !targetId) return "—";
  const label = targetType ? TARGET_TYPE_LABELS[targetType] || targetType : "";
  if (!targetId) return label || "—";
  // Keep readable short IDs/names, truncate UUIDs
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(targetId);
  const shortId = isUuid ? `#${targetId.slice(0, 8)}` : targetId;
  return label ? `${label} · ${shortId}` : shortId;
}

const METADATA_LABELS: Record<string, string> = {
  reason: "Reason",
  section: "Section",
  format: "Format",
  rowCount: "Rows",
  ticketCount: "Tickets",
  role: "Role",
  name: "Name",
  passkeyName: "Passkey",
  kind: "Type",
  operation: "Operation",
  affectedCount: "Affected",
  deletedCount: "Deleted",
  prunedCount: "Pruned",
  filename: "File",
  method: "Method",
  enabled: "Enabled",
  intervalHours: "Interval (h)",
  liveRestore: "Live restore",
};

export function formatAuditDetails(
  metadata: Record<string, unknown> | null | undefined
): string {
  if (!metadata || typeof metadata !== "object") return "—";
  const entries = Object.entries(metadata).filter(
    ([k, v]) => v !== null && v !== undefined && v !== "" && k !== "checksumSha256" && k !== "filters"
  );
  if (entries.length === 0) return "—";

  return entries
    .slice(0, 3)
    .map(([k, v]) => {
      const label = METADATA_LABELS[k] || k;
      if (k === "sizeBytes" && typeof v === "number") {
        const mb = v >= 1024 * 1024 ? `${(v / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;
        return `Size: ${mb}`;
      }
      if (typeof v === "boolean") return `${label}: ${v ? "Yes" : "No"}`;
      if (typeof v === "object") return `${label}: ${JSON.stringify(v)}`;
      return `${label}: ${String(v)}`;
    })
    .join(" · ");
}
