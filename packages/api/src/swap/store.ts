export type StoredSwapOutcome = 'confirmed' | 'failed' | 'unknown' | null

export interface SwapOrderRecord {
  requestId: string
  inputMint: string
  outputMint: string
  taker: string | null
  lastValidBlockHeight: string | null
  createdAt: string
}

export interface SwapExecutionRecord {
  requestId: string
  outcome: Exclude<StoredSwapOutcome, null>
  signature: string | null
  slot: string | null
  code: number | null
  message: string | null
  totalInputAmountAtomic: string | null
  totalOutputAmountAtomic: string | null
  inputAmountResultAtomic: string | null
  outputAmountResultAtomic: string | null
  updatedAt: string
}

export interface SwapExecutionStore {
  getOrder(requestId: string): SwapOrderRecord | null
  saveOrder(order: SwapOrderRecord): void
  getExecution(requestId: string): SwapExecutionRecord | null
  saveExecution(execution: SwapExecutionRecord): void
  deleteExecution(requestId: string): void
}

/**
 * Swap order and execution metadata, kept in memory. Orders expire within
 * about a minute (their blockhash), so nothing here needs to outlive a
 * restart; a restart only forgets the outcome of a submission that was still
 * unknown at that moment. No database file: a file the API could not write
 * once took every swap down.
 */
export function createMemorySwapExecutionStore(): SwapExecutionStore {
  const orders = new Map<string, SwapOrderRecord>()
  const executions = new Map<string, SwapExecutionRecord>()
  return {
    getOrder: (requestId) => orders.get(requestId) ?? null,
    saveOrder: (order) => orders.set(order.requestId, order),
    getExecution: (requestId) => executions.get(requestId) ?? null,
    saveExecution: (execution) => executions.set(execution.requestId, execution),
    deleteExecution: (requestId) => { executions.delete(requestId) },
  }
}
