export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      boxShadow: {
        glow: '0 20px 80px rgba(56, 132, 255, 0.25)'
      },
      backgroundImage: {
        'radial-glow': 'radial-gradient(circle at top left, rgba(59,130,246,0.25), transparent 35%), radial-gradient(circle at bottom right, rgba(168,85,247,0.2), transparent 30%)'
      }
    }
  },
  plugins: []
};
