import type { Account } from './profile/contract';
import type { Registration } from './registration';

// The API reserves the wallet when it prepares a transaction. A user can close
// the sheet and return to that same unsigned request before the blockhash expires.
let preview: { owner: string; status: Account['status']; plan: Registration } | undefined;
export function rememberPreview(data: Account, plan: Registration) {
  preview = { owner: data.authority, status: data.status, plan };
}
export function resumePreview(data: Account) {
  if (
    preview &&
    preview.owner === data.authority &&
    preview.status === data.status &&
    data.pending?.kind === 'referral' &&
    !data.pending.signature &&
    data.pending.expiry === preview.plan.expiry
  )
    return preview.plan;
}
export function forgetPreview(plan: Registration) {
  if (preview?.plan === plan) preview = undefined;
}

export function sol(lamports: string) {
  const digits = BigInt(lamports).toString().padStart(10, '0');
  const fraction = digits.slice(-9).replace(/0+$/, '');
  return digits.slice(0, -9) + (fraction ? '.' + fraction : '') + ' SOL';
}
