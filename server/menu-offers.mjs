export function offerPerUnit(offer, pricePaise, at) {
  if (!offer || at < offer.from || at >= offer.to) return 0;
  return Math.min(pricePaise, offer.type === "percent" ? Math.round(pricePaise * offer.value / 100) : offer.value);
}

export function allocateBillDiscount(lines, type, value) {
  const eligible = lines.reduce((sum, line) => sum + (line.offerPaise ? 0 : line.gross), 0);
  const requested = type === "percent" ? Math.round(eligible * value / 100) : value;
  const discount = Math.min(eligible, requested);
  const shares = lines.map((line, index) => {
    const raw = eligible && !line.offerPaise ? discount * line.gross / eligible : 0;
    return { index, value: Math.floor(raw), remainder: raw - Math.floor(raw) };
  });
  let rest = discount - shares.reduce((sum, share) => sum + share.value, 0);
  for (const share of [...shares].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (!rest || !share.remainder) break;
    share.value++;
    rest--;
  }
  const offers = lines.reduce((sum, line) => sum + line.offerPaise, 0);
  return { discount, requested, offers, shares: shares.map((share, index) => share.value + lines[index].offerPaise) };
}
