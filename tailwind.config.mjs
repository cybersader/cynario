/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Cynario brand ramp (accent). 500 reconciled to the mockups' #0d96e9.
        cynario: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7dd3fc',
          400: '#38b6f0',
          500: '#0d96e9',
          600: '#0b78c4',
          700: '#0a619e',
          800: '#0c5183',
          900: '#0e436c',
          950: '#082a47',
        },
        // Semantic role tokens — themed via CSS vars (src/styles/tokens.css).
        // RGB channels so opacity utilities work (e.g. bg-surface/60).
        // Components reference ROLES, never raw hex.
        canvas: 'rgb(var(--canvas) / <alpha-value>)',
        surface: 'rgb(var(--surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--surface-2) / <alpha-value>)',
        inset: 'rgb(var(--inset) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        'border-strong': 'rgb(var(--border-strong) / <alpha-value>)',
        fg: 'rgb(var(--fg) / <alpha-value>)',
        'fg-muted': 'rgb(var(--fg-muted) / <alpha-value>)',
        'fg-faint': 'rgb(var(--fg-faint) / <alpha-value>)',
        accent: 'rgb(var(--accent) / <alpha-value>)',
        'accent-mark': 'rgb(var(--accent-mark) / <alpha-value>)',
        'accent-tint': 'rgb(var(--accent-tint) / <alpha-value>)',
        'accent-strong': 'rgb(var(--accent-strong) / <alpha-value>)',
        'accent-fg': 'rgb(var(--accent-fg) / <alpha-value>)',
        'accent-action': 'rgb(var(--accent-action) / <alpha-value>)',
        'accent-action-fg': 'rgb(var(--accent-action-fg) / <alpha-value>)',
        success: 'rgb(var(--success) / <alpha-value>)',
        failure: 'rgb(var(--failure) / <alpha-value>)',
        warning: 'rgb(var(--warning) / <alpha-value>)',
        info: 'rgb(var(--info) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [
    // Device-pointer variants — gate the touch/mobile shell on the actual INPUT
    // DEVICE, not viewport width or zoom. `coarse:` = touch (phone/tablet),
    // `fine:` = mouse/trackpad (desktop/laptop). A narrow or zoomed desktop window
    // is still `fine` → keeps the desktop shell. (Mobile is a device, not a width.)
    function ({ addVariant }) {
      addVariant('coarse', '@media (pointer: coarse)');
      addVariant('fine', '@media (pointer: fine)');
    },
  ],
};
