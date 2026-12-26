/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0D1420',
        card: '#182333',
        overlay: '#223046',
        border: '#2B3C52',
        foreground: '#F8FAFC',
        muted: '#B3C4DA',
        reg: {
          chest: '#F59E0B',
          strongMix: '#EC4899',
          lightMix: '#A855F7',
          falsetto: '#38BDF8',
          breathy: '#2DD4BF',
          hit: '#22C55E',
        },
      },
      fontFamily: {
        sans: ['"Segoe UI"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Code"', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
