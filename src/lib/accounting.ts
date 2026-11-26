import type { Accounting, AccountingRule, CatalogObject, Company, Transaction } from '../types/transaction';
import { assignDayAmount, describeLedgerMatch, formatDayAmount, matchIncoming, matchLedger } from './ledger';
import { buildCatalogIndex, extractObjectName, generateObjectCode, matchObject } from './objects';
import { nameKey, normalizeText } from './text';

export const directionOf = (transaction: Transaction): 'IN' | 'OUT' =>
  (transaction.creditAmount || 0) > 0 ? 'IN' : 'OUT';

export const amountOf = (transaction: Transaction) =>
  directionOf(transaction) === 'IN' ? transaction.creditAmount || 0 : transaction.debitAmount || 0;

export function findRule(transaction: Transaction, rules: AccountingRule[]): AccountingRule | undefined {
  const direction = directionOf(transaction);
  const description = normalizeText(transaction.description);
  return rules.find(
    (rule) =>
      (rule.direction === 'ANY' || rule.direction === direction) &&
      rule.keyword
        .split('|')
        .map((keyword) => normalizeText(keyword))
        .some((keyword) => keyword && description.includes(keyword)),
  );
}

const emptyAccounting = (): Accounting => ({
  objectName: '',
  objectCode: '',
  objectStatus: 'NONE',
  candidates: [],
  debitAccount: '',
  creditAccount: '',
  reason: '',
  manual: {},
  invoiceIds: [],
});

/**
 * Gợi ý hạch toán cho từng giao dịch: đối tượng theo tên IN HOA khớp danh mục → sổ bán hàng / mua hàng → tên IN HOA → quy tắc,
 * tài khoản ngân hàng theo cài đặt, tài khoản đối ứng theo quy tắc. Không ghi đè trường đã sửa tay.
 * Tên không có trong danh mục được cấp mã mới (cùng tên → cùng mã).
 */
export function suggestAccounting(transactions: Transaction[], company: Company | null, ownNames: string[]): Transaction[] {
  if (!company) return transactions;
  const index = buildCatalogIndex(company);
  const takenCodes = new Set(index.codes);
  const newCodeByName = new Map<string, string>();
  const bankAccount = company.settings.bankAccountCode;
  const newCode = (name: string) => {
    const key = nameKey(name);
    if (!newCodeByName.has(key)) newCodeByName.set(key, generateObjectCode(name, takenCodes));
    return newCodeByName.get(key)!;
  };

  const dayAmount = assignDayAmount(transactions, company, ownNames);
  const incomingMatches = matchIncoming(transactions, company, ownNames, dayAmount);

  return transactions.map((transaction) => {
    const previous = transaction.accounting || emptyAccounting();
    const next: Accounting = { ...previous, manual: { ...previous.manual }, invoiceIds: [...previous.invoiceIds] };
    const direction = directionOf(transaction);
    const rule = findRule(transaction, company.rules);
    next.ruleId = rule?.id;
    next.sameDayAmountObject = direction === 'IN' ? formatDayAmount(dayAmount.get(transaction.id)?.candidates || []) || undefined : undefined;

    if (!next.manual.object) {
      next.candidates = [];
      next.ledgerRef = undefined;
      next.exportName = undefined;
      const described = extractObjectName(transaction.description, direction, ownNames);
      const describedMatch = described ? matchObject(described, direction, index) : null;
      const ledger = matchLedger(transaction, company, ownNames);
      if (ledger) next.ledgerRef = describeLedgerMatch(ledger, direction === 'IN');
      // Xác định được khách hàng / NCC trong sổ bán / mua hàng (theo tên, viết tắt, hoặc trùng tiền ở chế độ tự điền)
      // → cột "Đối tượng" ghi nguyên tên trong sổ. Sổ có nhiều tên chi tiết khác nhau thì để người dùng chọn.
      const ledgerSure = !!ledger && !ledger.ambiguous && (ledger.via !== 'AMOUNT' || company.settings.amountOnlyMatch === 'AUTO');
      if (ledgerSure) next.exportName = ledger!.name;
      // Khoản thu: một khách có hóa đơn cùng số tiền (lệch ngày trong hạn), hoặc học từ các khoản thu khác của người chuyển → ghép luôn,
      // người dùng sửa được. Bỏ qua khi tên trong diễn giải đã khớp thẳng khách / hóa đơn trong sổ (bằng chứng mạnh hơn).
      const strongLedger = !!ledger && (ledger.via === 'NAME' || ledger.via === 'INVOICE' || ledger.via === 'ALIAS');
      const incomingMatch = direction === 'IN' && !strongLedger ? incomingMatches.get(transaction.id) : undefined;
      if (incomingMatch) {
        next.exportName = incomingMatch.name;
        next.ledgerRef = incomingMatch.note;
      }

      /**
       * Mã của một tên: mã đã ghi nhớ → khớp một mã → nhiều mã nhưng cùng tên đầy đủ (mã trùng trong danh mục,
       * vd HKVIETJET / VIETJET) thì lấy mã đứng trước. null = nhiều đối tượng khác tên, cần chọn.
       */
      const codeFor = (name: string): { code: string; inCatalog: boolean } | { candidates: string[] } => {
        const preferred = company.preferredCodes?.[nameKey(name)];
        if (preferred && index.byCode.has(preferred.toUpperCase())) return { code: index.byCode.get(preferred.toUpperCase())!.code, inCatalog: true };
        const match = matchObject(name, direction, index);
        if (match.status === 'MATCHED') return { code: match.codes[0], inCatalog: true };
        if (match.status === 'AMBIGUOUS') {
          const sameNamed = new Set(match.codes.map((code) => nameKey(index.byCode.get(code.toUpperCase())?.name || code))).size === 1;
          return sameNamed ? { code: match.codes[0], inCatalog: true } : { candidates: match.codes };
        }
        return { code: newCode(name), inCatalog: false };
      };

      /** Gán đối tượng theo tên: có trong danh mục → mã đó; nhiều đối tượng khác tên → chọn; chưa có → mã mới (cùng tên cùng mã). */
      const assignByName = (name: string, matchedStatus: 'MATCHED' | 'LEDGER') => {
        next.objectName = name;
        const result = codeFor(name);
        if ('candidates' in result) {
          next.objectCode = '';
          next.objectStatus = 'AMBIGUOUS';
          next.candidates = result.candidates;
        } else {
          next.objectCode = result.code;
          next.objectStatus = result.inCatalog ? matchedStatus : 'NEW';
        }
      };

      if (incomingMatch) {
        assignByName(incomingMatch.name, 'LEDGER');
      } else if (describedMatch && describedMatch.status !== 'NONE' && !('candidates' in codeFor(described))) {
        assignByName(described, 'MATCHED');
      } else if (ledgerSure) {
        assignByName(ledger!.name, 'LEDGER');
      } else if (ledger) {
        // Chỉ trùng số tiền (chế độ gợi ý) hoặc sổ có nhiều tên chi tiết khác nhau: để người dùng chọn.
        const options = [ledger.name, ...ledger.alternatives].flatMap((name) => {
          const result = codeFor(name);
          return 'candidates' in result ? result.candidates : [result.code];
        });
        next.objectName = ledger.name;
        next.objectCode = '';
        next.objectStatus = 'AMBIGUOUS';
        next.candidates = [...new Set(options.filter(Boolean))];
      } else if (described) {
        assignByName(described, 'MATCHED');
      } else if (rule?.objectCode) {
        next.objectCode = rule.objectCode;
        next.objectStatus = 'RULE';
      } else {
        next.objectCode = '';
        next.objectStatus = 'NONE';
      }
    }

    const defaults = direction === 'IN'
      ? { debit: bankAccount, credit: '' }
      : { debit: '', credit: bankAccount };
    if (!next.manual.debitAccount) next.debitAccount = rule?.debitAccount || defaults.debit;
    if (!next.manual.creditAccount) next.creditAccount = rule?.creditAccount || defaults.credit;
    if (!next.manual.reason) next.reason = rule?.reason || '';

    return { ...transaction, accounting: next };
  });
}

/** Đối tượng cần thêm vào danh mục: mã tự sinh (NEW) hoặc mã người dùng gõ chưa có trong danh mục. */
export function collectNewObjects(transactions: Transaction[], company: Company | null): CatalogObject[] {
  if (!company) return [];
  const index = buildCatalogIndex(company);
  const result = new Map<string, CatalogObject>();
  for (const transaction of transactions) {
    const accounting = transaction.accounting;
    const code = accounting?.objectCode?.trim();
    if (!accounting || !code || index.codes.has(code.toUpperCase()) || result.has(code.toUpperCase())) continue;
    result.set(code.toUpperCase(), {
      code,
      name: accounting.objectName || code,
      address: '',
      taxCode: '',
      phone: '',
      kind: directionOf(transaction) === 'IN' ? 'CUSTOMER' : 'SUPPLIER',
      isNew: true,
    });
  }
  return [...result.values()];
}
