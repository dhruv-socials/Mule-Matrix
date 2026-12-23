/**
 * Mule Matrix design tokens (research.json -> ui.tokens).
 *
 * Neutral ramp is warm graphite built from paper #F4F4F2 and hairline #E3E3E0.
 * Flame is the single accent: primary action fill (flame-500 with ink text), selection and the trail
 * stroke (flame-600), accent text (flame-700). Flame-500 is never text or a thin stroke on light surfaces.
 * Category hues (blue, magenta, green) belong to off-ramp groups only; risk uses its own status set.
 * Hex values are mirrored for SVG / React Flow use in src/components/ui/tokens.ts. Keep the two in step.
 *
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Instrument Sans"', 'system-ui', 'sans-serif'],
        // Legacy alias: older pages still say font-display. It is the interface family now.
        display: ['"Instrument Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        // name: [size, line-height]
        meta: ['12px', '16px'],
        dense: ['13px', '18px'],
        body: ['14px', '20px'],
        title: ['16px', '24px'],
        section: ['18px', '26px'],
        // Page title h1. Not named 'page': that is a colour (bg-page) and text-page would paint the text paper-white.
        heading: ['22px', '28px'],
        kpi: ['28px', '32px'],
      },
      fontWeight: {
        // Only 400, 500 and 600 are loaded. Map bold to 600 so nothing renders faux bold.
        bold: '600',
        extrabold: '600',
        black: '600',
      },
      colors: {
        // Primitive neutral ramp
        n: {
          0: '#FFFFFF',
          25: '#FAFAF9',
          50: '#F4F4F2',
          100: '#EDEDEA',
          200: '#E3E3E0',
          300: '#C9C9C4',
          400: '#8F8F89',
          500: '#6B6B66',
          600: '#5C5C58',
          700: '#3F3F3B',
          800: '#262624',
          900: '#171716',
          1000: '#000000',
        },
        // Semantic surfaces
        page: '#F4F4F2',
        paper: '#F4F4F2',
        surface: '#FFFFFF',
        canvas: '#FAFAF9',
        raised: '#EDEDEA',
        line: '#E3E3E0',
        hairline: '#E3E3E0',
        control: '#8F8F89',
        // Text roles: text-ink, text-ink-secondary, text-ink-muted
        ink: {
          DEFAULT: '#171716',
          secondary: '#5C5C58',
          muted: '#6B6B66',
        },
        // Legacy alias for older pages (was #666666); now the muted text role.
        mute: '#6B6B66',
        // Black sidebar chrome
        chrome: {
          DEFAULT: '#000000',
          row: '#1C1C1B',
          fg: '#FFFFFF',
          secondary: '#A3A39D',
          label: '#8A8A85',
        },
        flame: {
          50: '#FFF4EC',
          100: '#FFE3D0',
          200: '#FFC49B',
          400: '#FF8B3D',
          500: '#FF6A13',
          600: '#EB5600',
          700: '#B84300',
        },
        danger: {
          DEFAULT: '#B42318',
          tint: '#FEF3F2',
        },
        warning: {
          DEFAULT: '#8A5A00',
          tint: '#FFF7E6',
          marker: '#FBB315',
        },
        risk: {
          'low-bg': '#EDEDEA',
          'low-fg': '#5C5C58',
          'medium-bg': '#FFF7E6',
          'medium-fg': '#8A5A00',
          'medium-marker': '#FBB315',
          'high-bg': '#FEF3F2',
          'high-fg': '#B42318',
          'critical-bg': '#B42318',
          'critical-fg': '#FFFFFF',
        },
        // Off-ramp groups. Fill colours for swatches, nodes and bar segments only; never text.
        cat: {
          'left-network': '#257DE0',
          'cashed-out': '#EE7FAC',
          merchant: '#008A17',
          retained: '#3F3F3B',
          'no-record': '#8F8F89',
          // Darker steps for the rare case a group colour must be text.
          'left-network-text': '#1757AC',
          'cashed-out-text': '#A3306A',
          'merchant-text': '#006C10',
        },
        edge: {
          DEFAULT: '#8F8F89',
          dim: '#C9C9C4',
          trail: '#EB5600',
          broken: '#B42318',
        },
      },
      borderRadius: {
        tag: '4px',
        control: '8px',
        card: '12px',
      },
      spacing: {
        sidebar: '240px',
        topbar: '56px',
        'case-header': '64px',
        panel: '400px',
      },
      maxWidth: {
        content: '1600px',
      },
      boxShadow: {
        subtle: '0 1px 2px rgba(0,0,0,0.05)',
        float: '0 8px 24px rgba(0,0,0,0.06)',
        // Selected table row marker, drawn inside the row (not a bar on a rounded box).
        'row-selected': 'inset 2px 0 0 #EB5600',
      },
      transitionTimingFunction: {
        DEFAULT: 'cubic-bezier(0.22, 1, 0.36, 1)',
        out: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      transitionDuration: {
        DEFAULT: '120ms',
        120: '120ms',
        160: '160ms',
        200: '200ms',
        240: '240ms',
        300: '300ms',
      },
      zIndex: {
        sticky: '10',
        drawer: '40',
        overlay: '50',
        toast: '60',
      },
    },
  },
  plugins: [],
};
