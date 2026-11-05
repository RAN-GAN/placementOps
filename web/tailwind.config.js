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
        catppuccin: {
          base: '#1e1e2e',
          mantle: '#181825',
          crust: '#11111b',
          surface0: '#313244',
          surface1: '#45475a',
          surface2: '#585b70',
          overlay0: '#6c7086',
          text: '#cdd6f4',
          subtext: '#a6adc8',
          mauve: '#cba6f7',
          pink: '#f5c2e7',
          blue: '#89b4fa',
          sky: '#89dceb',
          teal: '#94e2d5',
          green: '#a6e3a1',
          yellow: '#f9e2af',
          peach: '#fab387',
          red: '#f38ba8',
          lavender: '#b4befe',
        }
      }
    },
  },
  plugins: [],
}
