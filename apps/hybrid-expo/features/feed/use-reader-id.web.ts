import { usePrivy } from '@privy-io/react-auth';

export function useReaderId() {
  return usePrivy().user?.id ?? 'guest';
}
