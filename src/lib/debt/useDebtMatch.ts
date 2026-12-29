import { useEffect, useMemo, useRef, useState } from 'react';
import { settleLinks, type Decision, type MatchOptions, type MatchRequest, type MatchResult, type Receipt, type Sale } from './debtMatch.ts';
import type { WorkerInput, WorkerOutput } from './matchWorker.ts';

interface Done extends MatchResult { receipts: Receipt[]; sales: Sale[]; ask: MatchRequest }

/**
 * Ghép ở luồng nền. Lựa chọn tay vừa bấm hiện ngay trên kết quả đang có, phần còn lại tự tính lại phía sau.
 * `result` = null khi chưa có kết quả của đúng dữ liệu đang nạp.
 */
export function useDebtMatch(receipts: Receipt[], sales: Sale[], options: MatchOptions, decisions: Record<string, Decision>, cash: Record<string, boolean>) {
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState('');
  const ask = useMemo<MatchRequest>(() => ({ options, decisions, cash }), [options, decisions, cash]);
  const latest = useRef({ receipts, sales, ask });
  latest.current = { receipts, sales, ask };
  const worker = useRef<Worker | null>(null);
  /** Lượt đang tính; bấm thêm trong lúc đó thì chỉ tính lượt mới nhất sau khi xong. */
  const running = useRef<{ receipts: Receipt[]; sales: Sale[]; ask: MatchRequest } | null>(null);
  const sent = useRef<{ receipts: Receipt[]; sales: Sale[] } | null>(null);

  const stop = useRef(() => { worker.current?.terminate(); worker.current = null; running.current = null; sent.current = null; }).current;
  const start = useRef(() => {
    const want = latest.current;
    if (!want.receipts.length || !want.sales.length) return;
    // Đổi dữ liệu khi đang tính dữ liệu cũ: kết quả cũ không dùng được nữa → bỏ, tính ngay dữ liệu mới.
    if (running.current && (running.current.receipts !== want.receipts || running.current.sales !== want.sales)) stop();
    if (running.current) return;
    if (!worker.current) {
      worker.current = new Worker(new URL('./matchWorker.ts', import.meta.url), { type: 'module' });
      worker.current.onmessage = (event: MessageEvent<WorkerOutput>) => {
        const job = running.current;
        running.current = null;
        if (!job) return;
        if ('error' in event.data) { setError(event.data.error); return; }
        setError('');
        setDone({ ...event.data.result, ...job });
        if (latest.current.ask !== job.ask) start();
      };
      worker.current.onerror = (event) => { event.preventDefault(); stop(); setError(event.message || 'không khởi động được phần tính'); };
    }
    const post = (message: WorkerInput) => worker.current!.postMessage(message);
    if (sent.current?.receipts !== want.receipts || sent.current.sales !== want.sales) {
      post({ data: 1, receipts: want.receipts, sales: want.sales });
      sent.current = { receipts: want.receipts, sales: want.sales };
    }
    running.current = want;
    post({ ask: want.ask });
  }).current;

  useEffect(() => { start(); }, [receipts, sales, ask, start]);
  useEffect(() => stop, [stop]);

  const current = done && done.receipts === receipts && done.sales === sales ? done : null;
  const result = useMemo<MatchResult | null>(() => {
    if (!current) return null;
    return current.ask === ask ? current : { links: settleLinks(current.links, sales, decisions, cash), unsearched: current.unsearched };
  }, [current, ask, sales, decisions, cash]);
  return { result, pending: !error && receipts.length > 0 && sales.length > 0 && current?.ask !== ask, error };
}
