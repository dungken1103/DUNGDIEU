import { newId } from '../core/id';
import type { Transaction } from '../../types/transaction';

/** Một lệnh chuyển tiền đọc từ file Transfer…list…xlsx (khớp backend/src/statement/statement/transfer-list.ts). */
export interface TransferOrder {
  date: string;
  beneficiary: string;
  account: string;
  bank: string;
  amount: number;
  fee: number;
  feeBy: string;
  content: string;
  status: string;
}

export interface TransferResult {
  transactions: Transaction[];
  /** Số lệnh ghép được vào sao kê / trong đó có tách dòng phí. */
  matched: number;
  split: number;
  /** Lệnh "Thành công" nhưng không tìm thấy dòng sao kê khớp. */
  unmatched: TransferOrder[];
  /** Số lệnh không thành công — bỏ qua. */
  skipped: number;
}

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const dayNumber = (value: string) => {
  const match = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(value || '');
  return match ? Math.round(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])) / 86_400_000) : null;
};
/** Ngày lệch tối đa giữa ngày lập lệnh và ngày ngân hàng ghi sổ (lệnh lập tối muộn có thể ghi sổ hôm sau). */
const MAX_DAY_GAP = 3;

/**
 * Ghép lệnh chuyển tiền "Thành công" vào dòng ghi nợ của sao kê: cùng ngày (lệch tối đa vài ngày) và số tiền ghi nợ
 * bằng số tiền giao dịch + phí (người chuyển chịu phí) hoặc bằng số tiền giao dịch. Nội dung trùng thì được ưu tiên.
 * Dòng ghép được: thêm "Người thụ hưởng"; nếu ngân hàng gộp cả phí vào một dòng thì tách thành 2 dòng
 * (số tiền giao dịch / số tiền phí), giữ nguyên số CT và nội dung. Chạy lại nhiều lần không tách trùng.
 */
export function applyTransfers(transactions: Transaction[], transfers: TransferOrder[]): TransferResult {
  const done = transfers.filter((order) => plain(order.status) === 'thanh cong');
  const used = new Set<string>();
  const replace = new Map<string, Transaction[]>();
  const unmatched: TransferOrder[] = [];
  let split = 0;

  const free = (item: Transaction) => !item.duplicateOf && !item.beneficiary && !item.feeOf && !used.has(item.id) && (item.debitAmount ?? 0) > 0;

  for (const order of done) {
    const orderDay = dayNumber(order.date);
    const payerPays = !/nhận/i.test(order.feeBy);
    const totals = order.fee > 0 ? (payerPays ? [order.amount + order.fee, order.amount] : [order.amount, order.amount + order.fee]) : [order.amount];
    const content = plain(order.content);
    let best: { item: Transaction; total: number; score: number } | null = null;
    for (const item of transactions) {
      if (!free(item)) continue;
      const total = totals.find((value) => value === item.debitAmount);
      if (total === undefined) continue;
      const day = dayNumber(item.transactionDate);
      const gap = orderDay !== null && day !== null ? Math.abs(day - orderDay) : 0;
      if (gap > MAX_DAY_GAP) continue;
      // Nội dung trùng là bằng chứng mạnh nhất, rồi đến cùng ngày, rồi đến thứ tự trong sao kê.
      const sameContent = content.length >= 8 && plain(item.description).includes(content) ? 10 : 0;
      const score = sameContent + (3 - gap) + (total === totals[0] ? 1 : 0) * 0.5;
      if (!best || score > best.score) best = { item, total, score };
    }
    if (!best) {
      unmatched.push(order);
      continue;
    }
    used.add(best.item.id);
    const { item, total } = best;
    const principal: Transaction = { ...item, beneficiary: order.beneficiary };
    if (order.fee > 0 && total === order.amount + order.fee) {
      split += 1;
      principal.debitAmount = order.amount;
      // Số dư in trên sao kê là số dư sau cả hai khoản: dòng tiền giao dịch có số dư trước khi trừ phí.
      principal.balance = item.balance === null ? null : item.balance + order.fee;
      // Dòng phí ghi nội dung chi tiết là "Phí giao dịch" (user chốt 08/12/2026, thay cho việc giữ nguyên nội dung gốc).
      const fee: Transaction = { ...item, id: newId(), description: 'Phí giao dịch', debitAmount: order.fee, creditAmount: item.creditAmount, beneficiary: order.beneficiary, feeOf: item.id, accounting: undefined, confirmed: undefined, edited: undefined };
      replace.set(item.id, [principal, fee]);
    } else {
      replace.set(item.id, [principal]);
    }
  }

  return {
    transactions: transactions.flatMap((item) => replace.get(item.id) || [item]),
    matched: replace.size,
    split,
    unmatched,
    skipped: transfers.length - done.length,
  };
}
