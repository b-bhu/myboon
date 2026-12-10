import re

fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    content = f.read()

# 1. 注入状态计算
state_injection = """  const insufficientY = exceedsBalance(displayedAmountY, balanceY, estimatedY, nativeSolY ? nativeReserve ?? '0' : '0');

  const isXOnlyRange = !!(selectedLiquidityWindow && rangePoolState && selectedLiquidityWindow.minBinId >= rangePoolState.activeBinId);
  const isYOnlyRange = !!(selectedLiquidityWindow && rangePoolState && selectedLiquidityWindow.maxBinId <= rangePoolState.activeBinId);
  const isOneSidedRange = isXOnlyRange || isYOnlyRange;
  const dimUnusedX = rangeUserEditedRef.current && isYOnlyRange;
  const dimUnusedY = rangeUserEditedRef.current && isXOnlyRange;
  const dimAutoFill = rangeUserEditedRef.current && isOneSidedRange;
"""
content = content.replace("  const insufficientY = exceedsBalance(displayedAmountY, balanceY, estimatedY, nativeSolY ? nativeReserve ?? '0' : '0');", state_injection)

# 2. 替换 AutoFillControl
content = content.replace(
    "<AutoFillControl compact value={positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy} />",
    "<AutoFillControl compact value={dimAutoFill ? false : positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy || dimAutoFill} dimmed={dimAutoFill} />"
)

# 3. 替换 TokenAmountField X & Y
def patch_token_field(content, token_char):
    dim_var = f"dimUnused{token_char.upper()}"
    
    start_str = f"symbol={{pool?.token{token_char.upper()}.symbol ?? '{token_char.upper()}'}}"
    start_idx = content.find(start_str)
    if start_idx == -1: return content
    
    end_idx = content.find("/>", start_idx)
    block = content[start_idx:end_idx]
    
    block = block.replace(f"value={{displayedAmount{token_char.upper()}}}", f"value={{{dim_var} ? '0.00' : displayedAmount{token_char.upper()}}}")
    block = block.replace("disabled={executionBusy}", f"disabled={{executionBusy || {dim_var}}}")
    
    old_sec = f"secondaryValue={{calculated{token_char.upper()} && !displayedAmount{token_char.upper()}\n                  ? autoFillPendingLabel\n                  : pool ? tokenQuoteLabel(displayedAmount{token_char.upper()}, chartCurrentPrice, '{token_char.lower()}', pool.token{'Y' if token_char=='X' else 'X'}.symbol)\n                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmount{token_char.upper()}) ? 'Optional' : undefined) : undefined}}"
    new_sec = f"secondaryValue={{{dim_var} ? 'Not needed' : (calculated{token_char.upper()} && !displayedAmount{token_char.upper()}\n                  ? autoFillPendingLabel\n                  : pool ? tokenQuoteLabel(displayedAmount{token_char.upper()}, chartCurrentPrice, '{token_char.lower()}', pool.token{'Y' if token_char=='X' else 'X'}.symbol)\n                        ?? (!autoFillActive && isEmptyTokenAmount(displayedAmount{token_char.upper()}) ? 'Optional' : undefined) : undefined)}}"
    block = block.replace(old_sec, new_sec)
    
    old_err = f"error={{pool ? (insufficient{token_char.upper()} ? `Insufficient ${pool.token{token_char.upper()}.symbol} balance` : calculated{token_char.upper()} ? null : amount{token_char.upper()}Error) : amount{token_char.upper()}Error}}"
    new_err = f"error={{pool ? ((insufficient{token_char.upper()} && !{dim_var}) ? `Insufficient ${pool.token{token_char.upper()}.symbol} balance` : calculated{token_char.upper()} ? null : amount{token_char.upper()}Error) : amount{token_char.upper()}Error}}"
    block = block.replace(old_err, new_err)
    
    block = block.replace(f"hideErrorMessage={{insufficient{token_char.upper()}}}", f"hideErrorMessage={{insufficient{token_char.upper()} && !{dim_var}}}")
    
    block = block.replace(f"onHalf={{walletReady && canSpend{token_char.upper()} ? () => fillFromBalance('{token_char.lower()}', 2) : undefined}}", f"onHalf={{walletReady && canSpend{token_char.upper()} && !{dim_var} ? () => fillFromBalance('{token_char.lower()}', 2) : undefined}}")
    block = block.replace(f"onMax={{walletReady && canSpend{token_char.upper()} ? () => fillFromBalance('{token_char.lower()}', 1) : undefined}}", f"onMax={{walletReady && canSpend{token_char.upper()} && !{dim_var} ? () => fillFromBalance('{token_char.lower()}', 1) : undefined}}")
    
    return content[:start_idx] + block + content[end_idx:]

content = patch_token_field(content, 'X')
content = patch_token_field(content, 'Y')

# 4. 替换 Range Title
content = content.replace(
    "<Text style={styles.rangeTitle}>Price Range</Text>",
    "<Text style={styles.rangeTitle}>{isXOnlyRange ? `Your range · ${pool?.tokenX.symbol ?? 'X'} only` : isYOnlyRange ? `Your range · ${pool?.tokenY.symbol ?? 'Y'} only` : `Your range · ${pool?.tokenX.symbol ?? 'X'} + ${pool?.tokenY.symbol ?? 'Y'}`}</Text>"
)

with open(fpath, "w") as f:
    f.write(content)
print("[+] Patched MeteoraPoolPhaseTwoScreen.tsx")
