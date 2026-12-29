/** Ghép công nợ ở luồng riêng: cả năm có hàng chục nghìn dòng, tính trên trang thì trang đứng im. */
import { markCash, matchDebts, SEARCH_STEPS, type MatchRequest, type MatchResult, type Receipt, type Sale } from './debtMatch.ts';

export type WorkerInput = { data: number; receipts: Receipt[]; sales: Sale[] } | { ask: MatchRequest };
export type WorkerOutput = { result: MatchResult } | { error: string };

let receipts: Receipt[] = [];
let sales: Sale[] = [];
const reply = (message: WorkerOutput) => postMessage(message);

addEventListener('message', (event: MessageEvent<WorkerInput>) => {
  const message = event.data;
  if ('data' in message) { ({ receipts, sales } = message); return; }
  try {
    const unsearched = new Set<string>();
    const links = matchDebts(receipts, markCash(sales, message.ask.cash), message.ask.options, message.ask.decisions, { left: SEARCH_STEPS, unsearched });
    reply({ result: { links, unsearched } });
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) });
  }
});
