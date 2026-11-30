/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Space Grotesk"', '"Inter"', 'system-ui', 'sans-serif'],
        body: ['"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        void: {
          950: '#060608',
          900: '#0b0b0f',
          850: '#111117',
          800: '#181820',
        },
        alabaster: {
          50: '#FAF9F6',
          100: '#F4F1EA',
          200: '#E8E3D9',
        },
        gold: {
          200: '#FAF0C8',
          300: '#F5D67B',
          400: '#E5BE52',
          500: '#D4AF37',
          600: '#9A7218',
        },
        silver: {
          100: '#F4F4F5',
          300: '#D4D4D8',
          400: '#A1A1AA',
          600: '#52525B',
        },
        ruby: {
          400: '#FB7185',
          500: '#F43F5E',
          600: '#E11D48',
          700: '#BE123C',
        },
      },
      boxShadow: {
        'gold-glow': '0 0 28px rgba(212, 175, 55, 0.24), inset 0 1px 0 rgba(250, 240, 200, 0.24)',
        'panel': '0 24px 60px rgba(0, 0, 0, 0.65)',
        'panel-light': '0 14px 36px rgba(24, 24, 30, 0.08)',
      },
    },
  },
  plugins: [],
};
