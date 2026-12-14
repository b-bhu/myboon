import type { SpotTokenSummary } from './spot.api';

export function spotStatus(warnings: SpotTokenSummary['warnings']) {
  const verification = warnings.verification === 'verified' ? 'Verified token'
    : warnings.verification === 'unverified' ? 'Unverified token' : 'Verification unavailable';
  return { verification, risk: warnings.suspicious ? 'Suspicious signal' : null };
}
