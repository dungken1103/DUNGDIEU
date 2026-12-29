// Biểu tượng tự vẽ cho các ô chức năng ở trang chủ — màu logo công ty: nét xanh #1E4E9E, nền xanh nhạt, điểm nhấn đỏ #E02024.
const BLUE = '#1E4E9E';
const LIGHT = '#DCE6F6';
const RED = '#E02024';

function Icon({ size = 34, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/** Sao kê ngân hàng → phiếu: tờ sao kê có hình ngân hàng, mũi tên xuất ra. */
export function StatementIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="8" y="5" width="27" height="35" rx="4" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <path d="M13.5 15.5 21.5 10.5 29.5 15.5Z" fill={BLUE} stroke={BLUE} strokeWidth="1.5" />
      <path d="M15.5 18v6M19.5 18v6M23.5 18v6M27.5 18v6M13.5 26.5h16" stroke={BLUE} strokeWidth="2" />
      <path d="M13.5 31.5h16M13.5 35.5h9" stroke={BLUE} strokeWidth="2" />
      <circle cx="36" cy="36" r="8.5" fill={RED} />
      <path d="M31.8 36h8M36.6 32.6 40 36l-3.4 3.4" stroke="#fff" strokeWidth="2.3" />
    </Icon>
  );
}

/** Hóa đơn điện tử: tờ hóa đơn mép răng cưa, dấu đỏ đã kiểm. */
export function InvoiceIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M13 5h22a3 3 0 0 1 3 3v34l-4-3-4 3-4-3-4 3-4-3-4 3-4-3V8a3 3 0 0 1 3-3Z" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <path d="M16 13h16M16 19h16M16 25h9" stroke={BLUE} strokeWidth="2" />
      <circle cx="31" cy="30" r="6" fill={RED} />
      <path d="m28.2 30 2 2 3.8-4" stroke="#fff" strokeWidth="2.2" />
    </Icon>
  );
}

/** Đồng bộ từ cổng thuế: hai mũi tên xoay vòng quanh tờ hóa đơn. */
export function SyncIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M11 24A13 13 0 0 1 33.2 14.8" stroke={BLUE} strokeWidth="2.8" />
      <path d="M27.9 14.5 33.2 14.8 32.9 9.5" stroke={BLUE} strokeWidth="2.8" />
      <path d="M37 24A13 13 0 0 1 14.8 33.2" stroke={RED} strokeWidth="2.8" />
      <path d="M20.1 33.5 14.8 33.2 15.1 38.5" stroke={RED} strokeWidth="2.8" />
      <rect x="18.5" y="17.5" width="11" height="13" rx="2" fill={LIGHT} stroke={BLUE} strokeWidth="2" />
      <path d="M21.5 22h5M21.5 25.5h3.5" stroke={BLUE} strokeWidth="1.8" />
    </Icon>
  );
}

/** Người lao động từ CCCD: thẻ căn cước có ảnh, chip đỏ. */
export function IdCardIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="4.5" y="10.5" width="39" height="27" rx="4" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <circle cx="15.5" cy="20.5" r="4.2" fill={BLUE} />
      <path d="M8.8 32.5a6.7 5.6 0 0 1 13.4 0Z" fill={BLUE} />
      <rect x="27" y="15" width="8" height="6" rx="1.5" fill={RED} />
      <path d="M27 26h11M27 30.5h8" stroke={BLUE} strokeWidth="2" />
    </Icon>
  );
}

/** So sánh file hóa đơn: hai tờ chồng lên nhau, dấu khác đỏ. */
export function CompareIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="6.5" y="5.5" width="20" height="26" rx="3" fill="#fff" stroke={BLUE} strokeWidth="2.2" />
      <path d="M11 12h11M11 17h11M11 22h7" stroke={BLUE} strokeWidth="1.8" />
      <rect x="21.5" y="14.5" width="20" height="27" rx="3" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <path d="M26 21.5h11M26 26.5h11M26 31.5h7" stroke={BLUE} strokeWidth="1.8" />
      <circle cx="13" cy="37" r="7.5" fill={RED} />
      <path d="M9.6 35.4h6.8M9.6 38.6h6.8M14.8 32.6l-3.6 8.8" stroke="#fff" strokeWidth="1.9" />
    </Icon>
  );
}

/** Đối soát công nợ: hóa đơn và đồng tiền thu về, dấu đã thu đỏ. */
export function DebtIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="7.5" y="5.5" width="23" height="30" rx="3" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <path d="M12.5 13h13M12.5 18h13M12.5 23h6" stroke={BLUE} strokeWidth="2" />
      <circle cx="17" cy="35" r="7.5" fill="#fff" stroke={BLUE} strokeWidth="2.5" />
      <path d="M17 31.5v7M14.5 35h5" stroke={BLUE} strokeWidth="2" />
      <circle cx="35" cy="33" r="8.5" fill={RED} />
      <path d="m31 33 2.8 2.8 5.2-5.4" stroke="#fff" strokeWidth="2.4" />
    </Icon>
  );
}

/** Phiếu xuất kho PDF → Excel: thùng hàng xuất ra, tờ phiếu, mũi tên đỏ. */
export function StockIssueIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M6.5 17.5 20 11l13.5 6.5v15L20 39 6.5 32.5Z" fill={LIGHT} stroke={BLUE} strokeWidth="2.5" />
      <path d="M6.5 17.5 20 24l13.5-6.5M20 24v15" stroke={BLUE} strokeWidth="2.2" />
      <path d="m13 14.3 13.5 6.5" stroke={BLUE} strokeWidth="1.8" />
      <circle cx="36" cy="34" r="8.5" fill={RED} />
      <path d="M31.8 34h8M36.6 30.6 40 34l-3.4 3.4" stroke="#fff" strokeWidth="2.3" />
    </Icon>
  );
}

/** Bàn tay chào ở dòng "Xin chào" (thay emoji): nét xanh, vệt vẫy đỏ. */
export function WaveIcon({ size = 30 }: { size?: number }) {
  return (
    <Icon size={size}>
      <g transform="rotate(-18 24 28)" stroke={BLUE} strokeWidth="2.2" fill={LIGHT}>
        <rect x="7.5" y="23" width="5.5" height="13" rx="2.75" transform="rotate(-38 10 34)" />
        <rect x="14" y="9" width="5.5" height="19" rx="2.75" />
        <rect x="19.75" y="5.5" width="5.5" height="22" rx="2.75" />
        <rect x="25.5" y="7" width="5.5" height="21" rx="2.75" />
        <rect x="31.25" y="11" width="5.5" height="17" rx="2.75" />
        <rect x="13" y="21" width="24.5" height="21" rx="8" />
      </g>
      <path d="M38.5 7.5a9 9 0 0 1 4.5 6.5M41 2.5a14 14 0 0 1 6 10" stroke={RED} strokeWidth="2.2" />
      <path d="M6 41.5a9 9 0 0 1-3.5-6" stroke={RED} strokeWidth="2.2" />
    </Icon>
  );
}
