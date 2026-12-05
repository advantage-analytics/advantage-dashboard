/**
 * The sign-out behind "switch accounts" on `/oauth/consent`, apart from the
 * component so a spec can run it: sign out on this device, forget the
 * analytics identity, then leave for `/login`.
 *
 * Order matters. Nothing after the sign-out runs unless it succeeded: a
 * failed one leaves the session in place, so leaving would only draw the
 * same account again, and resetting analytics would unhook a person who is
 * still signed in. auth-js reports a failure by returning `error`, not by
 * throwing, so both shapes count.
 *
 * Resolves true when the person was sent on, false when the sign-out failed
 * and they are still here.
 */
export async function signOutToSwitchAccounts(deps: {
  signOut: () => Promise<{ error: unknown }>;
  resetAnalytics: () => void;
  goTo: (path: string) => void;
}): Promise<boolean> {
  const { error } = await deps
    .signOut()
    .catch((caught: unknown) => ({ error: caught ?? true }));
  if (error) return false;
  deps.resetAnalytics();
  deps.goTo("/login");
  return true;
}
