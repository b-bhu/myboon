// Manage transactions run in the native app. Match the .native.tsx extension
// so Metro selects the native hook before this web and test fallback.
export function usePositionsRecovery(_wallet: string | null, _managing: boolean) {
  return { blocked: false, notice: null };
}
