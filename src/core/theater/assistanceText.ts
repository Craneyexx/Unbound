import { extractVisibleNarrativeProse, splitCompletedResponseProtocol } from './memoryLedger.js';
import { visibleText } from './stageActions.js';

// Match the theater's visible prose. A partial assistant reply, edited turn or
// pasted action can end before a hidden block or fenced card closes.
export function assistanceText(text: string) {
  // Strip complete code fences first so a mixed reply can still be split on
  // standalone HTML documents without losing prose following the second card.
  const prose = extractVisibleNarrativeProse(splitCompletedResponseProtocol(text).visibleProse);
  return visibleText(prose)
    .replace(/(?:\x60{3}|<!--|<!doctype\s+html|<html\b)[\s\S]*$/i, '')
    .replace(/<(script|style|think)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '\n')
    .trim();
}
