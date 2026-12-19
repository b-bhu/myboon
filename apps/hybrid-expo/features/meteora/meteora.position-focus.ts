/** Place the requested pool first. Never substitute another position for
 * a receipt while the wallet indexer is still catching up. */
export function positionFocus<T extends { address: string; poolAddress: string }>(
  items: T[], poolAddress?: string, address?: string,
) {
  const inPool = (item: T) => poolAddress === undefined || item.poolAddress === poolAddress;
  const target = items.find(item => inPool(item) && (address === undefined || item.address === address));
  const rows = !address && !poolAddress ? items : [
    ...(target ? [target] : []),
    ...items.filter(item => item !== target && inPool(item)),
    ...items.filter(item => !inPool(item)),
  ];
  return { rows, target, missing: (address !== undefined || poolAddress !== undefined) && !target };
}
