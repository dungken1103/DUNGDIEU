/** @type {import('tailwindcss').Config} */
// Màu công ty (logo DUNG DIEU): xanh #1E4E9E làm màu chính, đỏ #E02024 làm điểm nhấn.
// Các trang đang dùng lớp "teal-…" (màu chính) và "emerald- / green-…" (đã xong, khớp) → đặt lại dải teal thành dải xanh công ty, khỏi sửa từng trang.
const brandBlue = {
  50: '#f0f4fb', 100: '#dce6f6', 200: '#b9cbea', 300: '#8eaad9', 400: '#5b82c4',
  500: '#3463b0', 600: '#2557a8', 700: '#1e4e9e', 800: '#183f80', 900: '#153568', 950: '#0d2245',
};
const brandRed = {
  50: '#fef2f2', 100: '#fde3e3', 200: '#fbcaca', 300: '#f6a3a4', 400: '#ef6a6c',
  500: '#e02024', 600: '#c81b1f', 700: '#a8171a', 800: '#8b171a', 900: '#73181b',
};
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: { extend: { colors: { teal: brandBlue, emerald: brandBlue, green: brandBlue, brand: brandBlue, 'brand-red': brandRed } } },
  plugins: [],
};
