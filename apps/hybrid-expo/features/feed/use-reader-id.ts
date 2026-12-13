import { usePrivy } from '@privy-io/expo';

export function useReaderId() {
  return usePrivy().user?.id ?? 'guest';
}
