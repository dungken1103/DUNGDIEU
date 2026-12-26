import type { Accounting, AccountingRule, CatalogObject, Company, Transaction } from '../../types/transaction';
import { allDayAmountMatches, assignDayAmount, describeLedgerMatch, formatDayAmount, matchIncoming, matchLedger } from './ledger';
import { buildCatalogIndex, extractAllNames, extractObjectName, findEmployee, generateObjectCode, isEmployeeCode, isOwnCompanyName, matchObject } from './objects';
import { nameKey, normalizeText } from '../core/text';
import { categoryOf, counterAccountOf } from './categories';

/** TK tiền mặt mặc định cho Phiếu thu / chi tiền mặt. */
export const CASH_ACCOUNT = '1111';

/** Từ khóa loại trừ (trong danh sách `a|b|c`) khớp với diễn giải; không khớp → undefined. So không dấu, không phân biệt hoa thường. */
export function excludeKeywordOf(transaction: Transaction, keywords: string | undefined) {
  const description = normalizeText(transaction.description);
  return (keywords || '')
    .split('|')
    .map((keyword) => keyword.trim())
    .find((keyword) => keyword && description.includes(normalizeText(keyword)));
}

export const directionOf = (transaction: Transaction): 'IN' | 'OUT' =>
  (transaction.creditAmount || 0) > 0 ? 'IN' : 'OUT';

export const amountOf = (transaction: Transaction) =>
  directionOf(transaction) === 'IN' ? transaction.creditAmount || 0 : transaction.debitAmount || 0;

/**
 * Quy tắc áp dụng cho một giao dịch: quy tắc có từ khóa đầu tiên khớp (theo thứ tự); không có thì quy tắc mặc định
 * (từ khóa trống) đầu tiên đúng chiều tiền.
 */
export function findRule(transaction: Transaction, rules: AccountingRule[]): AccountingRule | undefined {
  const direction = directionOf(transaction);
  const description = normalizeText(transaction.description);
  const sameDirection = (rule: AccountingRule) => rule.direction === 'ANY' || rule.direction === direction;
  const keywordsOf = (rule: AccountingRule) => (rule.keyword || '').split('|').map((keyword) => normalizeText(keyword)).filter(Boolean);
  return (
    rules.find((rule) => sameDirection(rule) && keywordsOf(rule).some((keyword) => description.includes(keyword))) ||
    rules.find((rule) => sameDirection(rule) && !keywordsOf(rule).length)
  );
}

export const emptyAccounting = (): Accounting => ({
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

/** Diễn giải lý do khi người dùng tự chọn đối tượng: "Thu tiền <tên>" (khoản thu) / "Chuyển tiền cho <tên>" (khoản chi), tên theo danh mục. */
export const objectReason = (direction: 'IN' | 'OUT' | undefined, name: string) => (name.trim() ? `${direction === 'IN' ? 'Thu tiền của' : 'Chuyển tiền cho'} ${name.trim()}` : '');

/** Đối tượng chung cho người mua lẻ ("BÁN HÀNG CHO NGƯỜI TIÊU DÙNG", "Khách lẻ", "Khách không lấy hóa đơn"…). */
const RETAIL_CUSTOMER = /NGUOI TIEU DUNG|KHACH (HANG )?(LE|VANG LAI)\b|KHONG LAY HOA DON/;
export const isRetailCustomer = (name: string) => RETAIL_CUSTOMER.test(normalizeText(name));
const ORGANIZATION = /\b(CTY|CONG TY|CTCP|TNHH|DNTN|HTX|JSC|LTD|CORP|COMPANY|NGAN HANG)\b/;

/**
 * Tên người chuyển tiền vào: tên sửa tay → tên TK đối ứng / người thụ hưởng → tên tách từ diễn giải (bỏ tên chính chủ).
 * Tên người viết IN HOA ghi lại dạng "Nguyen Van An"; tên tổ chức giữ nguyên. Không ra tên → ''.
 */
/**
 * Tên bên kia do người dùng / ngân hàng / file lệnh chuyển tiền ghi. Tên đó là chính công ty (ngân hàng ghi tên chủ tài khoản vào cột đối ứng)
 * thì bỏ qua — đối tượng phải là người chuyển vào / người nhận.
 */
export function counterNameOf(transaction: Transaction, ownNames: string[]) {
  const override = transaction.nameOverride?.split(/\n+|;/)[0]?.trim();
  if (override) return override;
  return [transaction.counterName, transaction.beneficiary].map((name) => (name || '').trim()).find((name) => name && !isOwnCompanyName(name, ownNames)) || '';
}

export function payerNameOf(transaction: Transaction, ownNames: string[]) {
  const name = (counterNameOf(transaction, ownNames) || extractObjectName(transaction.description, 'IN', ownNames) || '').trim();
  if (!name || isRetailCustomer(name)) return '';
  if (name !== name.toUpperCase() || ORGANIZATION.test(normalizeText(name))) return name;
  return name.toLowerCase().split(/\s+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/**
 * Diễn giải lý do theo đối tượng. Khoản thu mà đối tượng là khách lẻ / người tiêu dùng chung → ghi tên người chuyển tiền
 * ("Thu tiền của Nguyen Van An") thay cho tên đối tượng chung; không tách được tên người chuyển thì vẫn ghi tên đối tượng.
 */
export function reasonFor(transaction: Transaction, objectLabel: string, ownNames: string[]) {
  const direction = directionOf(transaction);
  const payer = direction === 'IN' && isRetailCustomer(objectLabel) ? payerNameOf(transaction, ownNames) : '';
  return objectReason(direction, payer || objectLabel);
}

/**
 * Gợi ý hạch toán cho từng giao dịch: đối tượng theo tên IN HOA khớp danh mục → sổ bán hàng / mua hàng → tên IN HOA → quy tắc,
 * tài khoản ngân hàng theo cài đặt, tài khoản đối ứng theo quy tắc. Không ghi đè trường đã sửa tay.
 * Tên không có trong danh mục được cấp mã mới (cùng tên → cùng mã).
 */
/** Chuẩn bị dữ liệu dùng chung (danh mục, ghép số tiền + ngày) rồi trả hàm gợi ý cho từng dòng — gọi lần lượt theo thứ tự. */
function prepareSuggest(transactions: Transaction[], company: Company, ownNames: string[]) {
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
  const ledgerCodes = ledgerCodeIndex(company);

  return (transaction: Transaction): Transaction => {
    const previous = transaction.accounting || emptyAccounting();
    const next: Accounting = { ...previous, manual: { ...previous.manual }, invoiceIds: [...previous.invoiceIds] };
    const direction = directionOf(transaction);
    const rule = findRule(transaction, company.rules);
    next.ruleId = rule?.id;
    // Loại phiếu người dùng tự chuyển (nút tiền gửi ↔ tiền mặt) thắng quy tắc.
    if (!next.manual.voucherType) next.voucherType = rule?.voucherType && rule.voucherType !== 'AUTO' ? rule.voucherType : undefined;
    // Loại trừ khỏi phiếu thu / chi theo từ khóa của công ty (người dùng bấm tay thì giữ lựa chọn của người dùng).
    if (!next.manual.excluded) {
      next.excludedBy = excludeKeywordOf(transaction, company.settings.excludeKeywords);
      next.excluded = !!next.excludedBy;
    }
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
        // Khớp sổ bán / mua hàng mà sổ có cột mã → xuất phiếu bằng mã trong sổ (không ghi tên).
        const ledgerCode = matchedStatus === 'LEDGER' ? ledgerCodes.codeOf(name, direction) : '';
        if (ledgerCode) {
          next.objectCode = ledgerCode;
          next.objectStatus = 'LEDGER';
          next.exportName = undefined;
          return;
        }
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

      /** Mã duy nhất trong sổ của các tên khớp (khớp theo tên / số HĐ / viết tắt, không tính chỉ trùng số tiền); '' nếu không có hoặc nhiều mã. */
      const ledgerUniqueCode = (() => {
        if (!ledger || ledger.via === 'AMOUNT') return '';
        const found = [ledger.name, ...ledger.alternatives].map((name) => ledgerCodes.codeOf(name, direction));
        const distinct = new Set(found);
        return distinct.size === 1 && found[0] ? found[0] : '';
      })();

      // Tên TK đối ứng (cột của sao kê, nếu có) — tên do ngân hàng ghi, tin hơn tên đoán trong diễn giải:
      // (1) đối chiếu danh mục KH + NCC (tiền vào: KH trước; tiền ra: NCC trước); (2) chưa ra → tên trong sổ bán / mua.
      // Không ra mã → các bước cũ bên dưới (diễn giải, số tiền, quy tắc) y nguyên.
      // Tên bên kia: cột TK đối ứng của sao kê, hoặc "Người thụ hưởng" lấy từ file lệnh chuyển tiền (tên chính xác hơn diễn giải).
      const counterName = counterNameOf(transaction, ownNames);
      const counterCatalog = (() => {
        if (!counterName) return null;
        const status = matchObject(counterName, direction, index).status;
        if (status === 'NONE' && !company.preferredCodes?.[nameKey(counterName)]) return null;
        const result = codeFor(counterName);
        return 'candidates' in result || !result.inCatalog ? null : result.code;
      })();
      // Tên đối ứng của ngân hàng và Người thụ hưởng (file lệnh chuyển tiền) cùng khớp danh mục nhưng ra hai mã khác nhau → để người dùng chọn.
      const counterConflict = (() => {
        const beneficiary = transaction.beneficiary?.trim();
        if (!counterCatalog || !beneficiary || transaction.nameOverride || !transaction.counterName?.trim() || isOwnCompanyName(transaction.counterName, ownNames)) return null;
        if (nameKey(beneficiary) === nameKey(counterName)) return null;
        if (matchObject(beneficiary, direction, index).status === 'NONE' && !company.preferredCodes?.[nameKey(beneficiary)]) return null;
        const other = codeFor(beneficiary);
        if ('candidates' in other || !other.inCatalog || other.code === counterCatalog) return null;
        return [counterCatalog, other.code];
      })();
      const counterLedger = (() => {
        if (!counterName || counterCatalog) return null;
        const found = matchLedger({ ...transaction, description: counterName }, company, ownNames);
        return found && !found.ambiguous && found.via !== 'AMOUNT' ? found : null;
      })();

      // Quy tắc "mã đối tượng lấy từ danh sách nhân viên": người chuyển là nhân viên → mã nhân viên, thắng mọi cách ghép khác.
      const employee = rule?.objectSource === 'EMPLOYEE' ? findEmployee(extractAllNames(transaction.description, ownNames), index) : null;
      if (employee) {
        next.objectName = employee.name;
        next.objectCode = employee.code;
        next.objectStatus = 'RULE';
        next.exportName = undefined;
        next.ledgerRef = `Nhân viên ${employee.code} (theo quy tắc "${rule!.keyword}")`;
      } else if (rule?.objectSource === 'EMPLOYEE') {
        // Người chuyển không có trong danh sách nhân viên → để trống đối tượng (không ghép theo sổ / danh mục),
        // giao dịch vẫn xuất vào loại phiếu của quy tắc (vd Phiếu chi tiền mặt).
        next.objectName = '';
        next.objectCode = '';
        next.objectStatus = 'NONE';
        next.exportName = undefined;
        next.ledgerRef = `Không có nhân viên trùng tên người chuyển (quy tắc "${rule.keyword}") — để trống đối tượng`;
      } else if (counterConflict) {
        next.objectName = counterName;
        next.objectCode = '';
        next.objectStatus = 'AMBIGUOUS';
        next.candidates = counterConflict;
        next.exportName = undefined;
        next.ledgerRef = `Tên đối ứng "${counterName}" khác người thụ hưởng "${transaction.beneficiary}" — chọn đối tượng`;
      } else if (counterCatalog) {
        next.objectName = counterName;
        next.objectCode = counterCatalog;
        next.objectStatus = 'MATCHED';
        next.candidates = [];
        next.exportName = undefined;
        next.ledgerRef = `Theo tên TK đối ứng: ${counterName}`;
      } else if (counterLedger) {
        next.exportName = counterLedger.name;
        assignByName(counterLedger.name, 'LEDGER');
        next.ledgerRef = `Theo tên TK đối ứng: ${counterName} → ${describeLedgerMatch(counterLedger, direction === 'IN')}`;
      } else if (incomingMatch) {
        assignByName(incomingMatch.name, 'LEDGER');
      } else if (ledgerUniqueCode) {
        // Khớp tên trong sổ bán / mua hàng và tất cả tên khớp cùng một mã trong sổ (vd khách lẻ "KL"):
        // mã trong sổ thắng mã danh mục.
        next.objectName = ledger!.name;
        next.objectCode = ledgerUniqueCode;
        next.objectStatus = 'LEDGER';
        next.candidates = [];
        next.exportName = undefined;
      } else if (describedMatch && describedMatch.status !== 'NONE' && !('candidates' in codeFor(described))) {
        assignByName(described, 'MATCHED');
      } else if (ledgerSure) {
        assignByName(ledger!.name, 'LEDGER');
      } else if (ledger) {
        // Chỉ trùng số tiền (chế độ gợi ý) hoặc sổ có nhiều tên chi tiết khác nhau: để người dùng chọn.
        const options = [ledger.name, ...ledger.alternatives].flatMap((name) => {
          const ledgerCode = ledgerCodes.codeOf(name, direction);
          if (ledgerCode) return [ledgerCode];
          const result = codeFor(name);
          return 'candidates' in result ? result.candidates : [result.code];
        });
        const distinct = [...new Set(options.filter(Boolean))];
        next.objectName = ledger.name;
        if (distinct.length === 1 && ledger.via !== 'AMOUNT') {
          // Sổ ghi nhiều tên chi tiết khác nhau nhưng tất cả cùng một mã (vd khách lẻ "KL") → lấy luôn mã đó.
          next.objectCode = distinct[0];
          next.objectStatus = 'LEDGER';
          next.candidates = [];
        } else {
          next.objectCode = '';
          next.objectStatus = 'AMBIGUOUS';
          next.candidates = distinct;
        }
      } else if (described) {
        assignByName(described, 'MATCHED');
      } else if (rule?.objectCode) {
        next.objectCode = rule.objectCode;
        next.objectStatus = 'RULE';
      } else {
        next.objectCode = '';
        next.objectStatus = 'NONE';
      }
      // Người thụ hưởng (file lệnh chuyển tiền) không khớp danh mục / sổ / quy tắc nào → bê nguyên tên sang cột Đối tượng.
      if (!next.objectCode && !next.exportName && transaction.beneficiary?.trim()) {
        next.objectName = transaction.beneficiary.trim();
        next.exportName = transaction.beneficiary.trim();
        next.ledgerRef = next.ledgerRef || 'Lấy nguyên tên Người thụ hưởng (không có trong danh mục)';
      }
      // Đã khớp khách hàng / NCC trong sổ (tên xuất file) mà sổ có mã → xuất phiếu bằng mã trong sổ, không ghi tên.
      const exportCode = next.exportName ? ledgerCodes.codeOf(next.exportName, direction) : '';
      if (exportCode) {
        next.objectName = next.exportName!;
        next.objectCode = exportCode;
        next.objectStatus = 'LEDGER';
        next.candidates = [];
        next.exportName = undefined;
      }
    }

    // Chi từ ngân hàng cho nhân viên: đối tượng đã chọn trùng tên một nhân viên (kể cả khi danh mục NCC cũng có người cùng tên),
    // hoặc chưa có đối tượng mà diễn giải có tên đúng một nhân viên → dùng mã nhân viên.
    if (direction === 'OUT' && !next.manual.object && !isEmployeeCode(next.objectCode, index)) {
      // Chưa có đối tượng: xét cả tên TK đối ứng (vd rút tiền về quỹ cho người có tên trong danh sách nhân viên).
      const names = next.objectCode
        ? [next.objectName, next.exportName || ''].filter(Boolean)
        : [...(counterNameOf(transaction, ownNames) ? [counterNameOf(transaction, ownNames)] : []), ...extractAllNames(transaction.description, ownNames)];
      const employee = findEmployee(names, index);
      if (employee) {
        next.exportName = undefined;
        next.objectName = employee.name;
        next.objectCode = employee.code;
        next.objectStatus = 'MATCHED';
        next.candidates = [];
      }
    }
    // Đối tượng là nhân viên (và quy tắc không ép loại phiếu) → không xuất Phiếu chi tiền gửi mà xuất Phiếu thu tiền mặt.
    if (direction === 'OUT' && !next.voucherType && isEmployeeCode(next.objectCode, index)) {
      next.voucherType = 'CASH_RECEIPT';
      const note = `Chuyển tiền cho nhân viên ${next.objectCode} → Phiếu thu tiền mặt`;
      next.ledgerRef = next.ledgerRef ? `${next.ledgerRef} · ${note}` : note;
    }

    const allMatches = direction === 'IN' ? allDayAmountMatches(transaction, company) : [];
    next.sameDayAmountAll = allMatches.length ? allMatches : undefined;

    // TK mặc định theo loại phiếu sẽ xuất (xem accountsFor). Quy tắc hạch toán thắng TK theo loại thu / chi.
    const accounts = accountsFor(transaction, rule, next.voucherType, bankAccount);
    if (!next.manual.debitAccount) next.debitAccount = accounts.debit;
    if (!next.manual.creditAccount) next.creditAccount = accounts.credit;
    // Quy tắc không có diễn giải → "Thu tiền của <tên>" / "Chuyển tiền cho <tên>" theo đối tượng (tên theo danh mục, không có thì tên đã bê sang).
    // Dòng phí tách từ file lệnh chuyển tiền cũng ghi "Chuyển tiền cho <người thụ hưởng>" như dòng giao dịch chính.
    if (!next.manual.reason) {
      // Tên theo mã đối tượng trong danh mục; chưa rà ra tên thì lấy tên đã có, cuối cùng lấy chính mã đối tượng.
      const picked = (next.objectCode && index.byCode.get(next.objectCode.toUpperCase())?.name) || next.exportName || next.objectName || next.objectCode;
      next.reason = rule?.reason || reasonFor(transaction, picked || '', ownNames);
    }

    return { ...transaction, accounting: next };
  };
}

/** TK Nợ / Có: quy tắc → TK theo loại thu / chi (không áp dụng cho phiếu tiền mặt) → TK mặc định theo loại phiếu. */
function accountsFor(transaction: Transaction, rule: AccountingRule | undefined, voucherType: Accounting['voucherType'], bankAccount: string) {
  const direction = directionOf(transaction);
  // Phiếu tiền gửi ép loại: thu → Nợ TK ngân hàng, chi → Có TK ngân hàng.
  // Phiếu tiền mặt (vd nộp quỹ vào ngân hàng): phía ngân hàng theo chiều tiền, phía còn lại là TK tiền mặt.
  const cash = voucherType === 'CASH_RECEIPT' || voucherType === 'CASH_PAYMENT';
  const asReceipt = voucherType && !cash ? voucherType === 'RECEIPT' : direction === 'IN';
  const defaults = asReceipt
    ? { debit: bankAccount, credit: cash ? CASH_ACCOUNT : '' }
    : { debit: cash ? CASH_ACCOUNT : '', credit: bankAccount };
  const counter = !cash && asReceipt === (direction === 'IN') ? counterAccountOf(categoryOf(transaction)) : '';
  return {
    debit: rule?.debitAccount || (!asReceipt && counter) || defaults.debit,
    credit: rule?.creditAccount || (asReceipt && counter) || defaults.credit,
  };
}

/** Người dùng đổi loại thu / chi: cập nhật TK Nợ / Có (và đối tượng ngân hàng) của dòng đó, giữ ô đã sửa tay. */
export function applyCategory(transaction: Transaction, company: Company): Transaction {
  const previous = transaction.accounting;
  if (!previous) return transaction;
  const next: Accounting = { ...previous, manual: { ...previous.manual } };
  const accounts = accountsFor(transaction, findRule(transaction, company.rules), next.voucherType, company.settings.bankAccountCode);
  if (!next.manual.debitAccount) next.debitAccount = accounts.debit;
  if (!next.manual.creditAccount) next.creditAccount = accounts.credit;
  return { ...transaction, accounting: next };
}

export function suggestAccounting(transactions: Transaction[], company: Company | null, ownNames: string[]): Transaction[] {
  if (!company) return transactions;
  return transactions.map(prepareSuggest(transactions, company, ownNames));
}

/**
 * Như suggestAccounting nhưng chạy từng đợt, nhả cho trình duyệt vẽ lại giữa các đợt: vài nghìn dòng không làm treo trang
 * ("Trang không phản hồi"). Kết quả giống hệt bản chạy một lần. onProgress(đã xong, tổng).
 */
export async function suggestAccountingAsync(
  transactions: Transaction[],
  company: Company | null,
  ownNames: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Transaction[]> {
  if (!company) return transactions;
  const suggestRow = prepareSuggest(transactions, company, ownNames);
  const result: Transaction[] = [];
  const BATCH = 150;
  for (let start = 0; start < transactions.length; start += BATCH) {
    for (const transaction of transactions.slice(start, start + BATCH)) result.push(suggestRow(transaction));
    onProgress?.(result.length, transactions.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return result;
}

/**
 * Mã khách hàng / NCC theo tên trong sổ bán / mua hàng (file có cột mã). So theo nameKey (bỏ dấu, rút gọn loại hình);
 * khoản thu tra sổ bán hàng trước, khoản chi tra sổ mua hàng trước.
 */
export function ledgerCodeIndex(company: Company) {
  const build = (entries: Company['sales']) => {
    const map = new Map<string, string>();
    for (const entry of entries) {
      const code = entry.code?.trim();
      if (code && !map.has(nameKey(entry.name))) map.set(nameKey(entry.name), code);
    }
    return map;
  };
  const sales = build(company.sales || []);
  const purchases = build(company.purchases || []);
  const all = new Set([...sales.values(), ...purchases.values()].map((code) => code.toUpperCase()));
  return {
    codeOf: (name: string, direction: 'IN' | 'OUT') => {
      const key = nameKey(name);
      return (direction === 'IN' ? sales.get(key) ?? purchases.get(key) : purchases.get(key) ?? sales.get(key)) || '';
    },
    /** Mã đã có trong phần mềm (lấy từ sổ) — không phải đối tượng mới. */
    has: (code: string) => all.has(code.trim().toUpperCase()),
  };
}

/** Đối tượng cần thêm vào danh mục: mã tự sinh (NEW) hoặc mã người dùng gõ chưa có trong danh mục. */
export function collectNewObjects(transactions: Transaction[], company: Company | null): CatalogObject[] {
  if (!company) return [];
  const index = buildCatalogIndex(company);
  const ledgerCodes = ledgerCodeIndex(company);
  const result = new Map<string, CatalogObject>();
  for (const transaction of transactions) {
    const accounting = transaction.accounting;
    const code = accounting?.objectCode?.trim();
    if (!accounting || !code || index.codes.has(code.toUpperCase()) || ledgerCodes.has(code) || result.has(code.toUpperCase())) continue;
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
