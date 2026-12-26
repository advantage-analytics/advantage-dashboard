/** `next/navigation` for `clean-autosave-harness.tsx`: a refresh reads its match again. */
const router = {
  refresh: () => (window as unknown as { __refresh: () => void }).__refresh(),
};
export const useRouter = () => router;
