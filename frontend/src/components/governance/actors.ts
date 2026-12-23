/**
 * Demo identities behind the two roles, and the identity fields a reviewer can release.
 *
 * The backend refuses self-approval and releases a disclosure only to the investigator who made the
 * request, so the role switch in the top bar maps to two fixed actor names.
 */
import type { DisclosableField, UserRole } from '../../types';

export const INVESTIGATOR = 'lead_investigator';
export const REVIEWER = 'compliance_officer_apex';

export const actorFor = (role: UserRole) => (role === 'reviewer' ? REVIEWER : INVESTIGATOR);
export const roleLabel = (role: UserRole) => (role === 'reviewer' ? 'Compliance reviewer' : 'Investigator');

export const DISCLOSABLE_FIELDS: { id: DisclosableField; label: string }[] = [
  { id: 'real_name', label: 'Real name' },
  { id: 'phone', label: 'Phone number' },
  { id: 'real_account_number', label: 'Real account number' },
  { id: 'bank_branch', label: 'Bank branch' },
  { id: 'email', label: 'Email address' },
  { id: 'address', label: 'Postal address' },
  { id: 'id_type', label: 'ID type' },
  { id: 'id_number', label: 'ID number' },
];

/** Least-privilege default for a new approval. */
export const DEFAULT_FIELDS: DisclosableField[] = ['real_name', 'phone', 'real_account_number'];

export const fieldLabel = (id: string) => DISCLOSABLE_FIELDS.find((f) => f.id === id)?.label ?? id;
