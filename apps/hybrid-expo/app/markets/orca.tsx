import { visibleApp } from '@/lib/app-availability';
import { Redirect } from 'expo-router';
import { EarnScreen } from '@/features/earn/EarnScreen';

export default function Route() {
  if (!visibleApp('orca')) return <Redirect href="/" />;
  return <EarnScreen venue="orca" />;
}
