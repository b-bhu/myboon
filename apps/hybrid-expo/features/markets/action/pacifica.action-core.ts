import type { ActionVenueAdapter } from './action.contract';
import type { placeOrder, placeLimitOrder, setTPSL } from '@/features/perps/perps.signed-api';

export interface PacificaActionBody {
  side: 'long' | 'short';
  orderType: 'market' | 'limit';
  limitPriceText: string;
  tpPriceText: string;
  slPriceText: string;
}

/** The screen passes wallet.signMessage straight through — reuse its exact type. */
type PacificaSignMessage = Parameters<typeof placeOrder>[2];

export interface PacificaActionDeps {
  symbol: string;
  /** availableBalance * maxLeverage, computed by the screen. */
  maxNotional: number | null;
  /** availableBalance text for the quote row. */
  availableBalanceText: string | null;
  address: string | null;
  signMessage: PacificaSignMessage | null;
  /** Screen state hook: positions + balance refresh after an order. */
  refresh: () => void;
  /** Test seams: real signed-API calls by default; tests inject fakes. */
  placeLimitOrder?: typeof placeLimitOrder;
  placeOrder?: typeof placeOrder;
  setTPSL?: typeof setTPSL;
}

const reason = 'Pacifica is exit only. Open Wallet to manage funds.';

export function createPacificaActionAdapter(
  _deps: PacificaActionDeps,
): ActionVenueAdapter<PacificaActionBody, void> {
  return {
    venueId: 'pacifica',
    kind: 'perps',
    label: 'Pacifica',
    amountLabel: () => 'Amount',
    amountPrefix: () => '$',
    amountSuffix: () => null,
    confirm: () => ({ label: 'Exit only', accent: 'neg' }),
    validate: () => ({ title: reason, detail: null }),
    quote: () => ({ rows: [], loading: false, unavailableReason: reason }),
    submit: async () => ({ status: 'rejected', message: reason }),
  };
}
