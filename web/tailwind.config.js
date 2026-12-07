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
        overlay: '#121214',
        hair: {
          DEFAULT: '#1c1c20',
          strong: '#2f2f36',
        },
        ink: {
          DEFAULT: '#f2f2f2',
          2: '#b4b4b4',
          3: '#8a8a8a',
          4: '#6b6b6b',
        },
        ok: '#34d399',
        warn: '#fbbf24',
        bad: '#f87171',
        info: '#93b4ff',
      },
      fontFamily: {
        sans: ['"Geist"', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        control: '4px',
        card: '6px',
        sheet: '10px',
      },
      zIndex: {
        sticky: '10',
        dropdown: '20',
        chrome: '30',
        sheet: '40',
        modal: '50',
        toast: '60',
        palette: '70',
      },
    },
  },
  plugins: [],
};
