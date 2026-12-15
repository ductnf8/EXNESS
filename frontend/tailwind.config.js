/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: '#0b0e11',
          panel: '#12161c',
          border: '#1f2630',
          hover: '#1a2029',
          accent: '#ffcf01',
          up: '#0ecb81',
          down: '#f6465d',
        },
      },
    },
  },
  plugins: [],
};
