export type ContextPart = 'overview' | 'pools' | 'traders' | 'holders' | 'concentration'
export type TokenContext = {
  mint: string
  part: ContextPart
  fetchedAt: number
  stale: boolean
  source: string
  note?: string
  rows: { name: string; value: string; address?: string }[]
  symbol?: string
  name?: string
}
