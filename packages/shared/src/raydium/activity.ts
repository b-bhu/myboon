export type RaydiumActivity = {
  items: {
    signature: string
    path: string
    eventIndex: number
    slot: number
    time: number | null
    action: 'swap' | 'deposit' | 'withdrawal' | 'entry' | 'exit'
    amounts: { mint: string; decimals: number; amountRaw: string; direction: 'paid' | 'received' }[]
    actor?: string
    owner?: string
  }[]
  nextCursor: string | null
  coverage: 'complete' | 'partial'
  asOf: number
}
