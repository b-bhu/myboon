import type { MeteoraTransactionBundle } from '@myboon/shared/meteora';
import type { MeteoraPrepareContext } from './meteora.form';
import type { MeteoraAddLiquidityPreview, MeteoraClaimPreview, MeteoraRemovePreview } from './meteora.position-actions';

type Preview = MeteoraAddLiquidityPreview | MeteoraClaimPreview | MeteoraRemovePreview;

// This handoff lives only for one swipe. No transaction is retained by the
// display cache. The controller still checks pending submissions, simulates,
// verifies the signing wallet and checks the blockhash and quote deadlines.
export function createSwipePreparation() {
  let saved: {
    context: MeteoraPrepareContext;
    preview: Preview;
    fingerprint: string;
    bundle: MeteoraTransactionBundle;
    wallet: string;
  } | undefined;
  let used = false;
  const invalid = () => new Error('Position estimate changed or expired. Review the updated amounts.');
  return {
    save(context: MeteoraPrepareContext, preview: Preview, bundle: MeteoraTransactionBundle) {
      const wallet = context.walletAddress;
      if (used || saved || !wallet || !preview.estimate || preview.estimate.displayOnly ||
          bundle.resourceAddress !== preview.positionAddress || bundle.poolAddress !== preview.poolAddress ||
          preview.transactionCount !== bundle.transactions.length) throw invalid();
      saved = { context, preview, fingerprint: JSON.stringify(preview), bundle, wallet };
    },
    take(context: MeteoraPrepareContext, preview: Preview, action: MeteoraTransactionBundle['action']) {
      const prepared = saved;
      saved = undefined;
      used = true;
      const current = context.getWalletSnapshot?.() ?? context.wallet;
      const age = Date.now() - Date.parse(preview.estimate?.asOf ?? '');
      if (!prepared || prepared.context !== context || prepared.preview !== preview ||
          prepared.fingerprint !== JSON.stringify(preview) || prepared.bundle.action !== action ||
          context.pool.address !== prepared.bundle.poolAddress || !current.connected ||
          current.address !== prepared.wallet || context.walletAddress !== prepared.wallet ||
          !(age >= 0 && age < 30_000)) throw invalid();
      return prepared.bundle;
    },
  };
}

export type SwipePreparation = ReturnType<typeof createSwipePreparation>;
