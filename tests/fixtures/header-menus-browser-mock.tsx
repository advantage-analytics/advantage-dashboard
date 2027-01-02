/** What the header opens (search, the account menu's panels), which its harness leaves shut. */
const Shut = () => null;

export const SearchCommandPalette = Shut;
export const WhatsNewPanel = Shut;
export const WorkspaceOptionList = Shut;
export const BetaWelcomeDialog = Shut;
export const useBetaWelcomeTerms = () => ({ tier: "beta", hours: 2 });
export const useRequestLogout = () => () => {};
export const showMessages = () => {};
