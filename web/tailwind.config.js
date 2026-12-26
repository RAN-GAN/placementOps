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
        canvas: 'var(--canvas)',
        panel: 'var(--panel)',
        card: {
          DEFAULT: 'var(--card)',
          hover: 'var(--card-hover)',
        },
        overlay: 'var(--overlay)',
        elevated: 'var(--elevated)',
        editor: 'var(--editor-bg)',
        accent: 'var(--accent)',
        hair: {
          DEFAULT: 'var(--line)',
          strong: 'var(--line-strong)',
        },
        ink: {
          DEFAULT: 'var(--text-1)',
          2: 'var(--text-2)',
          3: 'var(--text-3)',
          4: 'var(--text-4)',
        },
        ok: {
          DEFAULT: 'var(--ok)',
          bg: 'var(--ok-bg)',
          line: 'var(--ok-line)',
        },
        warn: {
          DEFAULT: 'var(--warn)',
          bg: 'var(--warn-bg)',
          line: 'var(--warn-line)',
        },
        bad: {
          DEFAULT: 'var(--bad)',
          bg: 'var(--bad-bg)',
          line: 'var(--bad-line)',
        },
        info: {
          DEFAULT: 'var(--info)',
          bg: 'var(--info-bg)',
          line: 'var(--info-line)',
        },
      },
      fontFamily: {
        sans: ['"Adwaita Sans"', '"Inter"', '"Instrument Sans"', '"Noto Sans"', '-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"JetBrainsMono Nerd Font"', '"Adwaita Mono"', '"Liberation Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        control: '6px',
        card: '8px',
        sheet: '12px',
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
