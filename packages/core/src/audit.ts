// Denetim kaydı işlem kodları: API'nin yazabileceği her kod burada (K107). API'nin `audit()` tipi bu listeye bağlıdır,
// listede olmayan kod tip denetiminde durur; web her kodu iki dilde `audit.action.<kod>` anahtarıyla gösterir.
export const auditActions = [
  'auth.user_created', 'auth.session_created', 'auth.session_revoked', 'auth.sessions_revoked', 'auth.password_reset', 'auth.email_verified',
  'auth.google_signed_up', 'auth.google_signed_in', 'auth.google_linked', 'auth.google_link_refused',
  'organization.created', 'organization.updated', 'organization.settings_changed', 'organization.logo_changed', 'organization.logo_removed',
  'membership.role_changed', 'membership.removed', 'organization.ownership_transferred',
  'invitation.created', 'invitation.resent', 'invitation.revoked', 'invitation.accepted',
  'account.created', 'account.updated', 'account.deleted', 'account.archived', 'account.unarchived', 'accounts.template_applied',
  'ledger.settings_changed',
  'journal.created', 'journal.updated', 'journal.draft_deleted', 'journal.submitted', 'journal.approved', 'journal.rejected',
  'journal.posted', 'journal.reversed',
  'contact.created', 'contact.updated', 'contact.archived', 'contact.unarchived',
  'document.created', 'document.updated', 'document.draft_deleted', 'document.voided',
  'attachment.added', 'attachment.quarantined',
  'invoice.created', 'invoice.updated', 'invoice.issued', 'invoice.voided', 'bill.recorded', 'credit_note.created',
  'payment.recorded', 'payment.voided',
  'invoice_profile.updated',
  'tax_rate.created', 'tax_rate.version_added', 'tax_rate.archived', 'tax_rate.unarchived',
  'country_pack.accepted', 'country_pack.item_adopted',
  'export.requested', 'export.downloaded', 'export.permission_changed',
  'import.started', 'import.applied', 'import.undone',
  'bank.matched', 'bank.match_removed', 'bank.document_created', 'bank.reconciliation_locked', 'bank.reconciliation_unlocked',
  'company_profile.updated', 'compliance.status_changed', 'compliance.item_created', 'compliance.item_updated', 'compliance.item_archived',
] as const;

export type AuditAction = (typeof auditActions)[number];
