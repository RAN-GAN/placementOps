/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: '#000000',
        panel: '#0a0a0b',
        card: {
          DEFAULT: '#0c0c0e',
          hover: '#111113',
        },
        hair: {
          DEFAULT: '#1c1c20',
          strong: '#2b2b31',
        },
        ink: {
          DEFAULT: '#ededed',
          2: '#9b9b9b',
          3: '#6a6a6a',
          4: '#4a4a4a',
        },
        ok: '#10b981',
        warn: '#f59e0b',
        bad: '#ef4444',
      },
      fontFamily: {
        sans: ['"Geist"', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        card: '7px',
        control: '5px',
      },
    },
  },
  plugins: [],
};
