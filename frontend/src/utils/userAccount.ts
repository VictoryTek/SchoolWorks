/** Student accounts are identified by their email domain (same rule as the backend's accountType filter). */
export function isStudentEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith('@students.ocboe.com');
}

interface NameParts {
  firstName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
  email?: string | null;
}

/** "First Last", falling back to the display name and then the email. */
export function userFullName(u: NameParts): string {
  return [u.firstName, u.lastName].filter(Boolean).join(' ') || u.displayName || u.email || '';
}

/** Up to two initials for an avatar; '?' when there is nothing to go on. */
export function userInitials(u: NameParts): string {
  const first = u.firstName?.trim()[0];
  const last = u.lastName?.trim()[0];
  const fromParts = `${first ?? ''}${last ?? ''}`;
  if (fromParts) return fromParts.toUpperCase();
  const fallback = (u.displayName || u.email || '').trim()[0];
  return fallback ? fallback.toUpperCase() : '?';
}
