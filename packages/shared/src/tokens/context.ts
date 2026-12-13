export type ContextPart = 'overview' | 'pools' | 'traders' | 'holders'
export type TokenContext = {
  mint: string
  part: ContextPart
  fetchedAt: number
  stale: boolean
  source: string
  rows: { name: string; value: string; address?: string }[]
  symbol?: string
  name?: string
}
