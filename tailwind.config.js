/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  safelist: ["bg-tertiary", "hover:bg-tertiary", "text-tertiary"],
  theme: {
    extend: {
      colors: {
        border: "var(--ol-line)",
        input: "var(--ol-line)",
        ring: "var(--ol-blue-ring)",
        background: "var(--ol-canvas)",
        foreground: "var(--ol-ink)",
        surface: "var(--ol-surface)",
        "surface-variant": "var(--ol-surface-2)",
        "foreground-variant": "var(--ol-ink-3)",
        error: "var(--ol-err)",
        primary: { DEFAULT: "var(--ol-blue)", foreground: "var(--ol-white)" },
        secondary: { DEFAULT: "var(--ol-blue-soft)", foreground: "var(--ol-ink)" },
        tertiary: { DEFAULT: "var(--ol-surface-2)", foreground: "var(--ol-ink-2)" },
        destructive: { DEFAULT: "var(--ol-err)", foreground: "var(--ol-white)" },
        muted: { DEFAULT: "var(--ol-surface-2)", foreground: "var(--ol-ink-3)" },
        accent: { DEFAULT: "var(--ol-blue-soft)", foreground: "var(--ol-ink)" },
        popover: { DEFAULT: "var(--ol-surface)", foreground: "var(--ol-ink)" },
        card: { DEFAULT: "var(--ol-surface)", foreground: "var(--ol-ink)" },
      },
      borderRadius: { lg: "var(--ol-r-lg)", md: "var(--ol-r-md)", sm: "var(--ol-r-sm)" },
    },
  },
  plugins: [],
};
