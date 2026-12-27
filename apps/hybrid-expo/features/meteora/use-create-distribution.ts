import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type { MeteoraExecutionPoolState, MeteoraPoolBinLiquidity, MeteoraPoolDetail } from '@myboon/shared/meteora';
import { METEORA_BETA_MAX_POSITION_BINS, resolveManualRangeForDisplay } from '@myboon/shared/meteora';
import type { MeteoraPhaseTwoAdapter, MeteoraPhaseTwoPreview, MeteoraPositionDraft } from './meteora.form';
import { getPositionTokenMode } from './meteora.position-range';
import { centeredBinViewport, getMeteoraPoolLiquidityViewport, nextMeteoraChartBinViewport, rangeChartBinGeometry } from './meteora.position-form';
import {
  getMeteoraLiquidityDistribution,
  getMeteoraOwnLiquidityPreview,
  getMeteoraPoolLiquidityDistribution,
  getMeteoraSdkLiquidityDistribution,
} from '@/features/meteora/meteora.liquidity-distribution';

/** Keep the draft distribution aligned to the active bin and visible pool depth. */
export function useCreateDistribution({
  adapter, editing, pool, preview, rangePoolState, setRangePoolState, positionDraft,
  displayedAmountX, displayedAmountY, anyPositionAmount, chartCurrentPrice, liquidityRefreshSignal,
}: {
  adapter: MeteoraPhaseTwoAdapter;
  editing: boolean;
  pool: MeteoraPoolDetail | null;
  preview: MeteoraPhaseTwoPreview | null;
  rangePoolState: MeteoraExecutionPoolState | null;
  setRangePoolState: Dispatch<SetStateAction<MeteoraExecutionPoolState | null>>;
  positionDraft: MeteoraPositionDraft;
  displayedAmountX: string;
  displayedAmountY: string;
  anyPositionAmount: boolean;
  chartCurrentPrice: string | null;
  liquidityRefreshSignal?: number;
}) {
  const [poolLiquidity, setPoolLiquidity] = useState<{
    key: string;
    poolAddress: string;
    bins: readonly MeteoraPoolBinLiquidity[];
    error: string | null;
    loading: boolean;
  } | null>(null);
  const [poolLiquidityNonce, setPoolLiquidityNonce] = useState(0);
  const [chartViewport, setChartViewport] = useState<{ poolAddress: string; minBinId: number; maxBinId: number } | null>(null);
  // Resolve the same exact SDK bin boundaries used for validation. This stays
  // available for over-wide drafts so the UI can report e.g. 71 selected bins.
  const selectedLiquidityWindow = useMemo(() => {
    if (!pool || !rangePoolState || !positionDraft.requestedMinPrice || !positionDraft.requestedMaxPrice) return null;
    try {
      const range = resolveManualRangeForDisplay(
        rangePoolState, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice,
      );
      return {
        minBinId: range.minBinId, maxBinId: range.maxBinId, binCount: range.binCount,
        executableMinPrice: range.executableMinPrice, executableMaxPrice: range.executableMaxPrice,
      };
    } catch {
      return null;
    }
  }, [pool, rangePoolState, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice]);

  const viewportPool = pool?.address;
  const minBinId = selectedLiquidityWindow?.minBinId;
  const maxBinId = selectedLiquidityWindow?.maxBinId;
  // Keep a compact viewport stable as a gesture translates a range. It expands
  // only when a selected endpoint leaves the current window.
  useEffect(() => {
    if (!viewportPool || minBinId == null || maxBinId == null) {
      setChartViewport(null);
      return;
    }
    setChartViewport((previous) => {
      const prior = previous?.poolAddress === viewportPool
        ? { minBinId: previous.minBinId, maxBinId: previous.maxBinId } : null;
      const next = nextMeteoraChartBinViewport({ minBinId, maxBinId }, prior);
      return next ? { poolAddress: viewportPool, ...next } : null;
    });
  }, [viewportPool, minBinId, maxBinId]);

  const effectiveChartViewport = useMemo(() => {
    if (!selectedLiquidityWindow || !rangePoolState) return null;
    const centered = centeredBinViewport(selectedLiquidityWindow, rangePoolState.activeBinId);
    if (centered) return centered;
    return chartViewport && chartViewport.poolAddress === pool?.address
      ? { minBinId: chartViewport.minBinId, maxBinId: chartViewport.maxBinId }
      : nextMeteoraChartBinViewport(selectedLiquidityWindow);
  }, [chartViewport, pool?.address, selectedLiquidityWindow, rangePoolState]);
  const poolLiquidityViewport = useMemo(
    () => getMeteoraPoolLiquidityViewport(selectedLiquidityWindow, effectiveChartViewport),
    [selectedLiquidityWindow, effectiveChartViewport],
  );
  const poolLiquidityRequestKey = pool && poolLiquidityViewport
    ? `${pool.address}:${poolLiquidityViewport.minBinId}:${poolLiquidityViewport.maxBinId}:${poolLiquidityNonce}`
    : null;

  // This is a wallet-independent, cancellable SDK read for every canonical
  // bin currently visible in the retained viewport. A far-translated range
  // therefore cannot show old or invented-zero lower bars in its margin.
  useEffect(() => {
    if (!editing) return;
    if (!pool || !adapter.getPoolLiquidity || !selectedLiquidityWindow) {
      setPoolLiquidity(null);
      return undefined;
    }
    if (!poolLiquidityViewport || !poolLiquidityRequestKey) {
      setPoolLiquidity({
        key: `${pool.address}:viewport-too-wide:${poolLiquidityNonce}`,
        poolAddress: pool.address,
        bins: [],
        error: 'Visible liquidity window is too wide to load safely.',
        loading: false,
      });
      return undefined;
    }
    const key = poolLiquidityRequestKey;
    let cancelled = false;
    setPoolLiquidity({ key, poolAddress: pool.address, bins: [], error: null, loading: true });
    const timer = setTimeout(() => void adapter.getPoolLiquidity!(pool.address, poolLiquidityViewport.minBinId, poolLiquidityViewport.maxBinId).then((result) => {
      if (cancelled) return;
      setPoolLiquidity({ key, poolAddress: pool.address, bins: result.bins, error: null, loading: false });
      const activePrice = result.activePrice;
      if (activePrice && Number.isInteger(result.activeBinId)) {
        setRangePoolState((current) => {
          if (!current || current.poolAddress !== pool.address
            || (current.activeBinId === result.activeBinId && current.activePrice === activePrice)) return current;
          return { ...current, activeBinId: result.activeBinId, activePrice, refreshedAt: new Date().toISOString() };
        });
      }
    }).catch((error) => {
      if (!cancelled) setPoolLiquidity({
        key, poolAddress: pool.address, bins: [],
        error: error instanceof Error ? error.message : 'Pool liquidity is unavailable.', loading: false,
      });
    }), 100);
    return () => { cancelled = true; clearTimeout(timer); };
    // The key includes both viewport bounds. Editing amounts or changing a
    // preset within that viewport must not trigger another liquidity read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, adapter, pool?.address, !!selectedLiquidityWindow, poolLiquidityRequestKey, poolLiquidityNonce, liquidityRefreshSignal]);

  const chartMinPrice = selectedLiquidityWindow?.executableMinPrice
    ?? preview?.executableMinPrice ?? positionDraft.requestedMinPrice;
  const chartMaxPrice = selectedLiquidityWindow?.executableMaxPrice
    ?? preview?.executableMaxPrice ?? positionDraft.requestedMaxPrice;
  const chartGeometry = useMemo(() => (
    rangePoolState && selectedLiquidityWindow && effectiveChartViewport
      ? rangeChartBinGeometry({
        activeBinId: rangePoolState.activeBinId,
        minBinId: selectedLiquidityWindow.minBinId,
        maxBinId: selectedLiquidityWindow.maxBinId,
        viewport: effectiveChartViewport,
        inverted: false,
      })
      : null
  ), [rangePoolState, selectedLiquidityWindow, effectiveChartViewport]);
  // The bounded visible viewport is small enough to keep one screen column
  // per canonical bin. Grouping 70 bins into 56 columns aliases Spot's equal
  // per-bin allocation into an artificial jagged pattern.
  const chartBarCount = chartGeometry
    ? chartGeometry.domainMaxBin - chartGeometry.domainMinBin + 1
    : undefined;
  const depositTokenMode = getPositionTokenMode(positionDraft, pool?.tokenX.decimals ?? 9, pool?.tokenY.decimals ?? 6);
  const sdkAllocationReady = !!preview?.strategyAllocation && !!chartGeometry && !!rangePoolState;
  // The live preview carries the official SDK allocator, including active-bin
  // reserve mix and strategy math. Editing before a preview uses the labeled
  // estimate below and never substitutes it into execution.
  const liquidityDistribution = useMemo(() => sdkAllocationReady && chartGeometry && rangePoolState
    ? getMeteoraSdkLiquidityDistribution({
      allocations: preview.strategyAllocation!,
      minBinId: chartGeometry.domainMinBin,
      maxBinId: chartGeometry.domainMaxBin,
      activeBinId: rangePoolState.activeBinId,
      activePrice: rangePoolState.activePrice,
      binStep: rangePoolState.binStep,
      tokenXDecimals: pool?.tokenX.decimals ?? 9,
      tokenYDecimals: pool?.tokenY.decimals ?? 6,
      inverted: false,
      barCount: chartBarCount,
      selectedBinWindow: selectedLiquidityWindow
        ? { minBinId: selectedLiquidityWindow.minBinId, maxBinId: selectedLiquidityWindow.maxBinId }
        : null,
    })
    : getMeteoraLiquidityDistribution({
    strategy: positionDraft.strategy,
    mode: depositTokenMode,
    amountX: displayedAmountX,
    amountY: displayedAmountY,
    tokenXDecimals: pool?.tokenX.decimals ?? 9,
    tokenYDecimals: pool?.tokenY.decimals ?? 6,
    currentPrice: chartCurrentPrice ?? '',
    minPrice: chartMinPrice,
    maxPrice: chartMaxPrice,
    binStep: rangePoolState?.binStep ?? pool?.binStep ?? 1,
    inverted: false,
    barCount: chartBarCount,
      domainMinBin: chartGeometry && rangePoolState ? chartGeometry.domainMinBin - rangePoolState.activeBinId : undefined,
      domainMaxBin: chartGeometry && rangePoolState ? chartGeometry.domainMaxBin - rangePoolState.activeBinId : undefined,
    }), [
    sdkAllocationReady, preview?.strategyAllocation, rangePoolState, chartGeometry, chartBarCount,
    positionDraft.strategy, depositTokenMode, displayedAmountX, displayedAmountY,
    pool?.tokenX.decimals, pool?.tokenY.decimals, pool?.binStep, chartCurrentPrice,
    chartMinPrice, chartMaxPrice,
    selectedLiquidityWindow,
  ]);
  // The top preview layer: the person's own liquidity inside the selected
  // range, one bar per bin, shaped and side-scaled by the allocation.
  const ownLiquidityPreview = useMemo(() => {
    // Empty amounts have no allocation. Show the selected shape on the
    // actual grid until a quote supplies the funded weights.
    const shape = !anyPositionAmount && chartGeometry && selectedLiquidityWindow && rangePoolState
      && selectedLiquidityWindow.binCount <= METEORA_BETA_MAX_POSITION_BINS
      ? {
        first: selectedLiquidityWindow.minBinId - chartGeometry.domainMinBin,
        last: selectedLiquidityWindow.maxBinId - chartGeometry.domainMinBin,
        price: rangePoolState.activeBinId - chartGeometry.domainMinBin,
      } : null;
    return getMeteoraOwnLiquidityPreview({
      bars: liquidityDistribution.bars,
      strategy: positionDraft.strategy,
      selectedColumns: liquidityDistribution.selectedColumns ?? shape,
    });
  }, [liquidityDistribution, positionDraft.strategy, anyPositionAmount,
    rangePoolState, selectedLiquidityWindow, chartGeometry]);
  const currentPoolLiquidity = poolLiquidityRequestKey && poolLiquidity?.key === poolLiquidityRequestKey
    ? poolLiquidity : null;
  const poolLiquidityState: 'loading' | 'error' | undefined = poolLiquidityViewport
    ? !currentPoolLiquidity || currentPoolLiquidity.loading ? 'loading'
      : currentPoolLiquidity.error ? 'error' : undefined
    : selectedLiquidityWindow ? 'error' : undefined;
  const poolLiquidityBars = useMemo(() => getMeteoraPoolLiquidityDistribution({
    bins: poolLiquidityState ? [] : currentPoolLiquidity?.bins ?? [],
    minBinId: chartGeometry?.domainMinBin ?? 0,
    maxBinId: chartGeometry?.domainMaxBin ?? 0,
    currentPrice: chartCurrentPrice ?? '',
    tokenXDecimals: pool?.tokenX.decimals ?? 9,
    tokenYDecimals: pool?.tokenY.decimals ?? 6,
    inverted: false,
    barCount: liquidityDistribution.bars.length,
  }), [currentPoolLiquidity, poolLiquidityState, chartGeometry, chartCurrentPrice,
    pool?.tokenX.decimals, pool?.tokenY.decimals, liquidityDistribution.bars.length]);
  const liveBinCount = selectedLiquidityWindow?.binCount ?? null;
  return {
    chartGeometry, selectedLiquidityWindow, chartMinPrice, chartMaxPrice, liveBinCount,
    ownLiquidityPreview, poolLiquidityBars, poolLiquidityState, depositTokenMode,
    resetViewport: () => setChartViewport(null),
    reloadLiquidity: () => setPoolLiquidityNonce(n => n + 1),
  };
}
