import logoUrl from '../assets/logo.svg';

/** Logo công ty (hình thoi xanh, vòng tròn đỏ / trắng) trong ô brand-mark ở đầu trang. */
export function BrandLogo({ size = 30 }: { size?: number }) {
  return <img src={logoUrl} width={size} height={size} alt="Dịch vụ kế toán" draggable={false} />;
}
