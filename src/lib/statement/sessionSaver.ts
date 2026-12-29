import type { SaveState } from '../../components/statement/SessionsPanel';

/** Bản đang mở: id phiên và nội dung lấy CÙNG MỘT LÚC, không bao giờ ghép id của phiên này với dữ liệu của phiên khác. */
export interface OpenSession {
  id: string;
  body: object;
}

/**
 * Lưu phiên làm việc (tự lưu, "Lưu ngay", lưu nốt trước khi đóng bản).
 * Chỉ có một bộ lưu cho cả màn hình và luôn hỏi `read()` ngay lúc gửi: việc chạy lâu (bóc tách vài phút) bấm từ lúc
 * đang mở phiên A mà xong khi đang mở phiên B thì vẫn lưu đúng B vào B.
 */
export class SessionSaver {
  /** Còn chỗ sửa chưa lưu của bản đang mở. */
  dirty = false;
  private running: Promise<boolean> | null = null;

  constructor(
    private readonly options: {
      read: () => OpenSession | null;
      put: (id: string, body: object) => Promise<unknown>;
      onState: (state: SaveState) => void;
    },
  ) {}

  get saving() {
    return !!this.running;
  }

  markDirty() {
    this.dirty = true;
  }

  /** Bản đang mở vừa được thay / đóng: phần sửa của bản cũ (kể cả lượt gửi còn treo) không còn liên quan. */
  clear() {
    this.dirty = false;
    this.running = null;
  }

  /** Lưu bản đang mở. Đang lưu dở thì đợi xong rồi lưu nốt phần sửa thêm. Trả về true khi không còn gì chưa lưu ở lượt này. */
  async save(): Promise<boolean> {
    if (this.running) {
      const saved = await this.running;
      if (!this.dirty) return saved;
      return this.save();
    }
    const target = this.options.read();
    if (!target) return false;
    const running = this.send(target);
    this.running = running;
    try {
      return await running;
    } finally {
      if (this.running === running) this.running = null;
    }
  }

  /** Lưu nốt trước khi đóng bản: true = mọi chỗ sửa đã nằm trên máy chủ. */
  async flush(): Promise<boolean> {
    if (this.running) await this.running;
    // Sửa thêm đúng lúc đang gửi thì gửi tiếp; gửi lỗi thì dừng để hỏi người dùng.
    while (this.dirty) if (!(await this.save())) return false;
    return true;
  }

  private async send(target: OpenSession): Promise<boolean> {
    this.dirty = false;
    this.options.onState('saving');
    const stillOpen = () => this.options.read()?.id === target.id;
    try {
      await this.options.put(target.id, target.body);
      if (stillOpen()) this.options.onState(this.dirty ? 'pending' : 'saved');
      return true;
    } catch {
      // Trạng thái "Chưa lưu được" hiện ở đầu trang, nhịp tự lưu sau thử lại.
      if (stillOpen()) {
        this.dirty = true;
        this.options.onState('error');
      }
      return false;
    }
  }
}

/** Công ty ghi vào phiên: công ty đang chọn; không mở được công ty cũ (đã xóa, hết quyền, lỗi mạng) thì giữ liên kết sẵn có của phiên. */
export const sessionCompanyId = (selected: string | null | undefined, linked: string | null | undefined): string | null => selected ?? linked ?? null;
