/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: { 50:'#e6f9ef', 100:'#c8f5dd', 200:'#94e9bb', 300:'#4ade80', 400:'#22c55e', 500:'#16a34a', 600:'#00875a', 700:'#006e49', 800:'#00573a', 900:'#043d29' },
        navy: { 950:'#04070f', 900:'#060d1a', 850:'#0a1428', 800:'#0e1e38', 750:'#122544', 700:'#16305a', 600:'#1e4a8a' },
        ink: '#e2e8f0',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['Sora', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 10px 30px -12px rgba(0,0,0,.55)',
        glow: '0 0 0 1px rgba(34,197,94,.35), 0 8px 30px -8px rgba(34,197,94,.45)',
      },
    },
  },
  plugins: [],
};
