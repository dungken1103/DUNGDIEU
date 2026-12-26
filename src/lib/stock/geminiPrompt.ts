import { cleanRule, EXCEL_VALUES, type FormRule } from './stockIssue.ts';
import { cleanDocRule, type DocRule } from './docRule.ts';

/**
 * Lời nhắc chép sẵn để dán vào Gemini (trang gemini.google.com, không tốn lượt AI của web):
 * người dùng đính kèm 1 PDF phiếu xuất kho mẫu + 1 file Excel tổng hợp mẫu của công ty,
 * Gemini so 2 file và trả về một khối JSON = mẫu đọc phiếu + bố cục Excel, dán lại vào web là dùng được.
 */
export const GEMINI_PROMPT = `Tôi đính kèm 2 file của MỘT công ty:
1. Một file PDF phiếu xuất kho (có thể nhiều phiếu, nhiều trang).
2. Một file Excel tổng hợp mà công ty muốn nhận được từ các phiếu đó.

Hãy đọc kỹ cả 2 file, so sánh xem mỗi cột / ô trong Excel lấy từ chữ nào trên phiếu PDF, rồi trả về DUY NHẤT một khối JSON theo đúng cấu trúc bên dưới (không giải thích thêm). Một chương trình (không phải AI) sẽ dùng JSON này để tự đọc hàng trăm phiếu cùng mẫu, nên mọi chữ lấy từ phiếu phải CHÉP NGUYÊN VĂN như in trên PDF (đúng dấu, đúng hoa / thường, đúng dấu câu, kể cả lỗi chính tả).

{
  "title": "tiêu đề in trên mỗi phiếu, vd PHIẾU XUẤT KHO",
  "fields": {
    "soPhieu": { "label": "nhãn đứng ngay trước số phiếu, vd Số:", "until": "", "after": "" },
    "ngay": { "label": "Ngày", "after": "PHIẾU XUẤT KHO" },
    "maKhach": { "label": "..." },
    "tenKhach": { "label": "...", "until": "..." },
    "noiDung": { "label": "..." },
    "kho": { "label": "..." },
    "donVi": { "label": "..." },
    "diaChi": { "label": "..." },
    "dienThoai": { "label": "..." },
    "tongTienChu": { "label": "..." },
    "chungTuGoc": { "label": "..." }
  },
  "columns": [ { "header": "tiêu đề cột bảng hàng trên phiếu", "field": "stt" } ],
  "tableEnd": ["Cộng"],
  "decimal": ".",
  "ignore": [],
  "excel": {
    "title": "dòng tiêu đề trên cùng của sheet tổng hợp trong Excel",
    "sheetName": "tên sheet tổng hợp trong Excel",
    "perSlipSheets": true,
    "columns": [ { "header": "tiêu đề cột trong Excel", "value": "soPhieu", "width": 16 } ]
  }
}

Cách chương trình dùng từng phần:

fields — thông tin đầu / cuối phiếu. Chương trình lấy phần chữ đứng SAU "label" tới hết dòng; có "until" thì dừng trước chữ "until" (tìm trong dòng đó và tối đa 2 dòng dưới). "after": chỉ tìm nhãn nằm sau chữ này.
- soPhieu = số phiếu (BẮT BUỘC); ngay = ngày lập phiếu (BẮT BUỘC; phiếu in "Ngày 14 tháng 11 năm 2026" thì label "Ngày" và after = tiêu đề phiếu, để không nhầm với "Ngày in" hay ngày ký cuối phiếu); maKhach = mã khách hàng / mã đối tượng; tenKhach = họ tên người nhận / khách hàng / bộ phận; noiDung = nội dung / lý do xuất; kho = xuất tại kho; donVi = tên đơn vị (công ty) ở góc trên; diaChi = địa chỉ đơn vị; dienThoai = điện thoại đơn vị; tongTienChu = tổng tiền bằng chữ; chungTuGoc = số chứng từ gốc kèm theo.
- Hai nhãn cùng một dòng (vd "Họ và tên: A    Mã số: B"): nhãn trước ghi until = nhãn sau. Giá trị dài xuống dòng: until = nhãn của dòng kế tiếp.
- Phiếu không in thông tin nào thì BỎ key đó khỏi JSON (không ghi label rỗng).

columns — tiêu đề các cột của bảng hàng trên PHIẾU PDF, từ TRÁI sang PHẢI, mỗi cột một mục, đủ mọi cột kể cả cột không cần. Tiêu đề in 2 dòng thì ghép bằng một dấu cách. field là một trong: stt = số thứ tự; ten = tên vật tư, hàng hóa; ma = mã hàng / mã hiệu; dvt = đơn vị tính; donGia = đơn giá; soLuong = số lượng (có 2 cột "Yêu cầu" và "Thực xuất" thì "Thực xuất" là soLuong, "Yêu cầu" là bo; không ghi cột cha "Số lượng"); chietKhau = khuyến mại / chiết khấu; thanhTien = thành tiền; bo = cột không cần lấy.

tableEnd — chữ đứng đầu dòng cộng ngay dưới bảng hàng (vd "Cộng", "Tổng cộng").
decimal — dấu thập phân trong số của bảng: "." nếu số in kiểu 0.5 hoặc 1,200,000; "," nếu kiểu 0,5 hoặc 1.200.000.
ignore — chỉ những chữ lặp lại ở đầu / chân mỗi trang không thuộc phiếu (giờ in, đường dẫn web, số trang). Không có thì để [].

excel — bố cục file Excel công ty muốn, xem theo sheet TỔNG HỢP (sheet có mọi dòng hàng của mọi phiếu, mỗi dòng hàng một dòng):
- title: chữ ở dòng tiêu đề trên cùng sheet đó (không có thì "").
- sheetName: tên sheet đó.
- perSlipSheets: true nếu file Excel còn có mỗi phiếu một sheet riêng (bố cục như phiếu in), false nếu chỉ có sheet tổng hợp.
- columns: các cột của sheet tổng hợp từ TRÁI sang PHẢI. header = tiêu đề cột chép nguyên văn từ Excel; width = độ rộng cột trong Excel (số, bỏ qua nếu không biết); value là MỘT trong: ${EXCEL_VALUES.map((value) => `"${value}"`).join(', ')}.
  Nghĩa: stt = số thứ tự chạy 1, 2, 3… của sheet; soPhieu, ngay và các key của fields ở trên = thông tin đầu phiếu tương ứng; sttDong = số thứ tự in trên phiếu; ten, ma, dvt, donGia, soLuong, chietKhau, thanhTien = cột bảng hàng in trên phiếu; tinhTien = cột Excel tự tính Đơn giá × Số lượng − Chiết khấu (dùng khi Excel có công thức thành tiền); trong = cột không lấy được từ phiếu (để trống).
  So từng ô của vài dòng Excel với phiếu PDF để chọn value đúng. Nếu Excel không có sheet tổng hợp mà chỉ có các sheet từng phiếu thì lập columns theo bảng hàng của sheet phiếu.

Chỉ trả về khối JSON hợp lệ, không thêm chú thích trong JSON.`;

/**
 * Đọc câu trả lời Gemini người dùng dán vào: bỏ ```json, lấy khối { … } đầu tiên, làm sạch thành FormRule.
 * Thiếu số phiếu / số lượng → báo lỗi bằng tiếng Việt để người dùng hỏi lại Gemini.
 */
export function parseGeminiAnswer(text: string): FormRule | DocRule {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Không thấy khối JSON trong câu trả lời. Hãy chép cả đoạn Gemini trả về (từ dấu { đến dấu }).');
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error('JSON Gemini trả về bị lỗi cú pháp. Nhờ Gemini "trả lại đúng JSON hợp lệ" rồi dán lại.');
  }
  const source = raw as Record<string, unknown>;
  // Mẫu tổng quát (giấy tờ bất kỳ): có kind = "doc" hoặc có sheets.
  if (source.kind === 'doc' || Array.isArray(source.sheets)) {
    const rule = cleanDocRule({ ...source, kind: 'doc' });
    if (!rule.fields.length || !rule.sheets.length) throw new Error('Mẫu Gemini trả về chưa có thông tin (fields) hoặc sheet Excel (sheets) hợp lệ. Nhờ Gemini kiểm tra lại regex rồi dán lại.');
    return rule;
  }
  // Gemini đôi khi trả fields dạng mảng [{ key, label, … }] thay vì object.
  if (Array.isArray(source.fields)) {
    source.fields = Object.fromEntries(
      source.fields.filter((item) => item && typeof item === 'object' && 'key' in item).map((item) => [String((item as { key: unknown }).key), item]),
    );
  }
  const rule = cleanRule(source);
  const missing = [!rule.fields.soPhieu && 'nhãn số phiếu (soPhieu)', !rule.columns.some((column) => column.field === 'soLuong') && 'cột số lượng (soLuong)'].filter(Boolean);
  if (missing.length) throw new Error(`Định dạng Gemini trả về còn thiếu ${missing.join(' và ')}. Nhờ Gemini bổ sung rồi dán lại.`);
  return rule;
}
