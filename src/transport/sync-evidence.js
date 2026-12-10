export const INTERNET_EVIDENCE_MS = 5 * 60_000;
export const RADIO_EVIDENCE_MS = 45_000;

export function freshTipMatches(chain, tip, now = Date.now()) {
  return !!tip && tip.expires > now && tip.hex === chain.tipHex && tip.height === chain.height;
}
