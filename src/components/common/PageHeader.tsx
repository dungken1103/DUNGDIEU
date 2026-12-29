import { type ReactNode } from 'react';
import { LayoutGrid } from 'lucide-react';
import { AccountMenu } from '../account/AccountMenu';
import { BrandLogo } from '../BrandLogo';

/** Thanh đầu trang chung của các trang công cụ: logo (bấm về trang chủ), tên trang, nút riêng của trang, Trang chủ, tài khoản. */
export function PageHeader({ title, onHome, children }: { title: string; onHome: () => void; children?: ReactNode }) {
  return (
    <header className="app-header">
      <div className="page-wide flex items-center justify-between gap-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <button className="brand-mark brand-home" onClick={onHome} title="Về trang chủ" aria-label="Về trang chủ" type="button"><BrandLogo /></button>
          <div className="min-w-0 truncate font-bold tracking-tight text-slate-900">Dịch vụ kế toán <span className="font-normal text-slate-400">· {title}</span></div>
        </div>
        <div className="flex flex-none items-center gap-2">
          {children}
          <button className="button button-ghost" onClick={onHome} type="button"><LayoutGrid size={15} /> <span className="hidden sm:inline">Trang chủ</span></button>
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
