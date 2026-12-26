/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#F5F5F7',
        card: '#FFFFFF',
        overlay: '#EFF1F5',
        border: '#DFE1E7',
        foreground: '#1D1D1F',
        muted: '#626671',
        brand: '#0066D6',
        reg: {
          chest: '#F59E0B',
          strongMix: '#EC4899',
          lightMix: '#A855F7',
          falsetto: '#38BDF8',
          breathy: '#2DD4BF',
          hit: '#22C55E',
        },
      },
      // Existing tags share their graph hue but need darker text on paper.
      textColor: {
        'sky-200': '#0054A9', 'sky-300': '#005FC6', 'sky-400': '#005FC6',
        'emerald-300': '#006D54', 'emerald-400': '#006D54',
        'amber-100': '#703700', 'amber-200': '#7F4500', 'amber-300': '#8C4900',
        'pink-200': '#921052', 'pink-300': '#A20D5B', 'pink-400': '#A20D5B',
        'purple-300': '#6C31A9', 'purple-400': '#6C31A9',
        'red-300': '#B61B28', 'red-400': '#C52432',
        'teal-300': '#006E70', 'teal-400': '#006E70',
        'slate-200': '#343844', 'slate-300': '#434754', 'slate-400': '#52596A', 'slate-500': '#606572',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"PingFang SC"', '"Segoe UI"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', 'ui-monospace', '"Cascadia Mono"', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
