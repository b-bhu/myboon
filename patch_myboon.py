import re

fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    content = f.read()

# 1. 注入状态计算
injection = """  const insufficientY = exceedsBalance(displayedAmountY, balanceY, estimatedY, nativeSolY ? nativeReserve ?? '0' : '0');

  const isXOnlyRange = !!(selectedLiquidityWindow && rangePoolState && selectedLiquidityWindow.minBinId >= rangePoolState.activeBinId);
  const isYOnlyRange = !!(selectedLiquidityWindow && rangePoolState && selectedLiquidityWindow.maxBinId <= rangePoolState.activeBinId);
  const isOneSidedRange = isXOnlyRange || isYOnlyRange;
  const dimUnusedX = rangeUserEditedRef.current && isYOnlyRange;
  const dimUnusedY = rangeUserEditedRef.current && isXOnlyRange;
  const dimAutoFill = rangeUserEditedRef.current && isOneSidedRange;
"""
content = content.replace("  const insufficientY = exceedsBalance(displayedAmountY, balanceY, estimatedY, nativeSolY ? nativeReserve ?? '0' : '0');", injection)

# 2. 替换 AutoFillControl
old_autofill = "<AutoFillControl compact value={positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy} />"
new_autofill = "<AutoFillControl compact value={dimAutoFill ? false : positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy} dimmed={dimAutoFill} />"
content = content.replace(old_autofill, new_autofill)

# 3. 替换 TokenAmountField X
old_x = """              <TokenAmountField
                compact
                symbol={pool?.tokenX.symbol ?? 'X'}
                iconUrl={tokenXIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenX.iconUrl}
                value={displayedAmountX}
                calculated={calculatedX}
                estimated={estimatedX}
                disabled={executionBusy}
                secondaryValue={calculatedX && !displayedAmountX
                  ? autoFillPendingLabel
                  : pool ? tokenQuoteLabel(displayedAmountX, chartCurrentPrice, 'x', pool.tokenY.symbol)
                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmountX) ? 'Optional' : undefined) : undefined}
                balance={walletReady
                  ? balanceX ?? 'Checking…'
                  : undefined}
                error={pool ? (insufficientX ? `Insufficient ${pool.tokenX.symbol} balance` : calculatedX ? null : amountXError) : amountXError}
                hideErrorMessage={insufficientX}
                accent={METEORA_COLORS.tokenX}
                onChangeText={(value) => changeAmount('x', value)}
                onBlur={() => markTouched('amountX')}
                onHalf={walletReady && canSpendX ? () => fillFromBalance('x', 2) : undefined}
                onMax={walletReady && canSpendX ? () => fillFromBalance('x', 1) : undefined}
              />"""
new_x = """              <TokenAmountField
                compact
                symbol={pool?.tokenX.symbol ?? 'X'}
                iconUrl={tokenXIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenX.iconUrl}
                value={dimUnusedX ? '0.00' : displayedAmountX}
                calculated={calculatedX}
                estimated={estimatedX}
                disabled={executionBusy || dimUnusedX}
                secondaryValue={dimUnusedX ? 'Not needed' : (calculatedX && !displayedAmountX
                  ? autoFillPendingLabel
                  : pool ? tokenQuoteLabel(displayedAmountX, chartCurrentPrice, 'x', pool.tokenY.symbol)
                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmountX) ? 'Optional' : undefined) : undefined)}
                balance={walletReady
                  ? balanceX ?? 'Checking…'
                  : undefined}
                error={pool ? ((insufficientX && !dimUnusedX) ? `Insufficient ${pool.tokenX.symbol} balance` : calculatedX ? null : amountXError) : amountXError}
                hideErrorMessage={insufficientX && !dimUnusedX}
                accent={METEORA_COLORS.tokenX}
                onChangeText={(value) => changeAmount('x', value)}
                onBlur={() => markTouched('amountX')}
                onHalf={walletReady && canSpendX && !dimUnusedX ? () => fillFromBalance('x', 2) : undefined}
                onMax={walletReady && canSpendX && !dimUnusedX ? () => fillFromBalance('x', 1) : undefined}
              />"""
content = content.replace(old_x, new_x)

# 4. 替换 TokenAmountField Y
old_y = """              <TokenAmountField
                compact
                symbol={pool?.tokenY.symbol ?? 'Y'}
                iconUrl={tokenYIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenY.iconUrl}
                value={displayedAmountY}
                calculated={calculatedY}
                estimated={estimatedY}
                disabled={executionBusy}
                secondaryValue={calculatedY && !displayedAmountY
                  ? autoFillPendingLabel
                  : pool ? tokenQuoteLabel(displayedAmountY, chartCurrentPrice, 'y', pool.tokenX.symbol)
                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmountY) ? 'Optional' : undefined) : undefined}
                balance={walletReady
                  ? balanceY ?? 'Checking…'
                  : undefined}
                error={pool ? (insufficientY ? `Insufficient ${pool.tokenY.symbol} balance` : calculatedY ? null : amountYError) : amountYError}
                hideErrorMessage={insufficientY}
                accent={METEORA_COLORS.tokenY}
                onChangeText={(value) => changeAmount('y', value)}
                onBlur={() => markTouched('amountY')}
                onHalf={walletReady && canSpendY ? () => fillFromBalance('y', 2) : undefined}
                onMax={walletReady && canSpendY ? () => fillFromBalance('y', 1) : undefined}
              />"""
new_y = """              <TokenAmountField
                compact
                symbol={pool?.tokenY.symbol ?? 'Y'}
                iconUrl={tokenYIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenY.iconUrl}
                value={dimUnusedY ? '0.00' : displayedAmountY}
                calculated={calculatedY}
                estimated={estimatedY}
                disabled={executionBusy || dimUnusedY}
                secondaryValue={dimUnusedY ? 'Not needed' : (calculatedY && !displayedAmountY
                  ? autoFillPendingLabel
                  : pool ? tokenQuoteLabel(displayedAmountY, chartCurrentPrice, 'y', pool.tokenX.symbol)
                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmountY) ? 'Optional' : undefined) : undefined)}
                balance={walletReady
                  ? balanceY ?? 'Checking…'
                  : undefined}
                error={pool ? ((insufficientY && !dimUnusedY) ? `Insufficient ${pool.tokenY.symbol} balance` : calculatedY ? null : amountYError) : amountYError}
                hideErrorMessage={insufficientY && !dimUnusedY}
                accent={METEORA_COLORS.tokenY}
                onChangeText={(value) => changeAmount('y', value)}
                onBlur={() => markTouched('amountY')}
                onHalf={walletReady && canSpendY && !dimUnusedY ? () => fillFromBalance('y', 2) : undefined}
                onMax={walletReady && canSpendY && !dimUnusedY ? () => fillFromBalance('y', 1) : undefined}
              />"""
content = content.replace(old_y, new_y)

# 5. 替换 Range Title
old_title = "<Text style={styles.rangeTitle}>Price Range</Text>"
new_title = "<Text style={styles.rangeTitle}>{isXOnlyRange ? `Your range · ${pool?.tokenX.symbol ?? 'X'} only` : isYOnlyRange ? `Your range · ${pool?.tokenY.symbol ?? 'Y'} only` : `Your range · ${pool?.tokenX.symbol ?? 'X'} + ${pool?.tokenY.symbol ?? 'Y'}`}</Text>"
content = content.replace(old_title, new_title)

with open(fpath, "w") as f:
    f.write(content)
print("[+] Patched MeteoraPoolPhaseTwoScreen.tsx")
