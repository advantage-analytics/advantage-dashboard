/**
 * The invite dialog's binding decision, lifted out of the component so it can
 * be tested without rendering it (T26, T33).
 *
 * A targeted invitation binds ONE login to ONE coach-managed roster row. A
 * pasted list is many people, so a target cannot mean anything while the
 * field holds chips. That used to be a guard at each writer of `target`; it is
 * now a derivation, so no writer can break it: whatever has been picked, the
 * dialog's target is null while the field is a list.
 *
 * Why it matters: one `profileId` carried to twelve addresses makes twelve
 * open invitations naming the same row. `accept_program_invite` binds it to
 * whoever clicks first and answers the other eleven `already_claimed`.
 */

/** The dialog's effective target: nothing while the field holds a list. */
export function inviteTarget<T>(picked: T | null, listed: boolean): T | null {
  return listed ? null : picked;
}

export interface InviteRequest {
  email: string;
  playerId: string | null;
}

/**
 * What the send loop hands `inviteMember`, one entry per address, in order.
 * At most one entry ever carries a `playerId`: a target exists only when the
 * field is not a list, and then the send is one address.
 */
export function inviteRequests(
  addresses: readonly string[],
  picked: { profileId: string } | null,
  listed: boolean,
): InviteRequest[] {
  const target = inviteTarget(picked, listed);
  const bindOne = target !== null && addresses.length === 1;
  return addresses.map((email) => ({
    email,
    playerId: bindOne ? target.profileId : null,
  }));
}

/**
 * Addresses deduped the way `create_program_invite` compares them: on
 * `lower(email)`. Keeps the first spelling. Two spellings of one address used
 * to send twice, and the second invitation replaced the first's token (T28).
 */
export function uniqueAddresses(addresses: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const address of addresses) {
    const key = address.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(address);
  }
  return out;
}
