/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // ---- Dark cellar tokens, 02-experience-design.md section 1.1 ----
        // Exact hex values, contrast already computed in that doc. The CSS
        // variables in src/index.css carry the same values for plain CSS.
        //
        // The rule worth repeating here, where people will actually read it:
        // bordeaux (#7A1E2B) is 1.84:1 on cellar ink, so it is a fill only.
        // Bordeaux text and icons on dark use bordeaux-text (#E07A88).
        cellar: {
          ink: '#14100E',     // --bg, app background
          surface: '#1E1915', // --surface, cards, sheets, nav
          raised: '#2A231D',  // --surface-raised, menus, hover, input fill
          line: '#3A322A',    // --border, hairlines (decorative only)
        },
        parchment: {
          DEFAULT: '#F3EDE3', // --text, 16.24:1 on ink
          soft: '#C9BBA6',    // --text-2, secondary
          muted: '#A99A86',   // --text-3, captions and metadata
        },
        bordeaux: {
          DEFAULT: '#7A1E2B', // --accent, FILLS ONLY on dark
          text: '#E07A88',    // --accent-text, links, active tab, icons
          mid: '#C85A6A',     // --accent-mid, large graphics, selected rings
        },
        brass: {
          DEFAULT: '#C6A15B', // --brass, value, ratings, focus ring
          bright: '#D9BC7A',  // --brass-bright, hover, small brass text
        },
        sage: {
          DEFAULT: '#8A9A7B', // --sage, ready-to-drink fills
          text: '#A8B99A',    // --sage-text, ready text and small icons
        },
        // Named for the job, because `amber` and `error` would collide with
        // Tailwind's own amber scale, which existing pages still use.
        drinksoon: '#D9A441', // --amber, drink soon, low confidence
        clay: '#E88A7A',      // --error, errors, past window

        // ---- Light parchment tokens, section 1.2 ----
        // Present so a later light mode has real values to switch to.
        // Nothing in this slice renders them, and no theme toggle exists yet.
        day: {
          bg: '#FAF6EF',
          surface: '#FFFFFF',
          raised: '#F1E9DB',
          line: '#E0D5C3',
          text: '#1C1712',
          'text-soft': '#5A5046',
          'text-muted': '#6E6356',
          brass: '#7A5F22',  // brass text on light; #C6A15B is fill only there
          sage: '#4A5D3A',
          amber: '#7A5510',
          error: '#9B2C1E',
        },

        // ---- Legacy palettes, kept on purpose ----
        // Existing pages use wine-*, gold-*, and charcoal-* in hundreds of
        // places. Deleting or remapping them in a shell slice would restyle
        // every page at once, blind. They stay until each page moves to the
        // cellar tokens on purpose, then they can go in one clean commit.
        wine: {
          50: '#fdf2f4',
          100: '#fce7eb',
          200: '#fad1da',
          300: '#f6abbe',
          400: '#ef7899',
          500: '#e44d77',
          600: '#d02d5f',
          700: '#ae214c',
          800: '#8e1f43',
          900: '#722f37',
          950: '#430d1c',
        },
        gold: {
          50: '#fdfaeb',
          100: '#faf2c9',
          200: '#f6e38e',
          300: '#f0cf53',
          400: '#eabc2a',
          500: '#d4af37',
          600: '#b4821f',
          700: '#905f1d',
          800: '#774c1f',
          900: '#653f20',
          950: '#3a1f0f',
        },
        charcoal: {
          50: '#f6f6f6',
          100: '#e7e7e7',
          200: '#d1d1d1',
          300: '#b0b0b0',
          400: '#888888',
          500: '#6d6d6d',
          600: '#5d5d5d',
          700: '#4f4f4f',
          800: '#454545',
          900: '#2a2a2a',
          950: '#171717',
        },
      },
      fontFamily: {
        // Doc 02 section 3.2 wants Fraunces and Inter self-hosted as
        // variable woff2 subsets, with no Google call at runtime. This
        // slice cannot add font binaries, so Fraunces is named first and
        // the stack falls back to Playfair Display (already loaded by
        // index.html) and then Georgia. Nothing looks broken today, and
        // the day the files land in public/fonts/ with @font-face rules in
        // index.css, every font-display surface picks Fraunces up with no
        // component changes. That follow-up also removes the existing
        // Google Fonts <link> from index.html. No new runtime call here.
        sans: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        display: ['Fraunces', '"Playfair Display"', 'Georgia', '"Times New Roman"', 'serif'],
      },
      borderRadius: {
        // Section 1.3. Tailwind's own scale stays for the old pages.
        control: '10px',
        card: '16px',
        sheet: '20px',
        label: '4px', // label thumbnails: labels are paper
      },
      transitionDuration: {
        micro: '160ms',
        standard: '240ms',
        sheet: '360ms',
      },
      transitionTimingFunction: {
        cellar: 'cubic-bezier(0.2, 0, 0, 1)',
        exit: 'cubic-bezier(0.4, 0, 1, 1)',
      },
    },
  },
  plugins: [],
}
