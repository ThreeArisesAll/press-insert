/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  safelist: ["bg-tertiary", "hover:bg-tertiary", "text-tertiary"],
  theme: {
    extend: {
      colors: {
        border: "var(--pi-line)",
        input: "var(--pi-line)",
        ring: "var(--pi-blue-ring)",
        background: "var(--pi-canvas)",
        foreground: "var(--pi-ink)",
        surface: "var(--pi-surface)",
        "surface-variant": "var(--pi-surface-2)",
        "foreground-variant": "var(--pi-ink-3)",
        error: "var(--pi-err)",
        primary: { DEFAULT: "var(--pi-blue)", foreground: "var(--pi-white)" },
        secondary: { DEFAULT: "var(--pi-blue-soft)", foreground: "var(--pi-ink)" },
        tertiary: { DEFAULT: "var(--pi-surface-2)", foreground: "var(--pi-ink-2)" },
        destructive: { DEFAULT: "var(--pi-err)", foreground: "var(--pi-white)" },
        muted: { DEFAULT: "var(--pi-surface-2)", foreground: "var(--pi-ink-3)" },
        accent: { DEFAULT: "var(--pi-blue-soft)", foreground: "var(--pi-ink)" },
        popover: { DEFAULT: "var(--pi-surface)", foreground: "var(--pi-ink)" },
        card: { DEFAULT: "var(--pi-surface)", foreground: "var(--pi-ink)" },
      },
      borderRadius: { lg: "var(--pi-r-lg)", md: "var(--pi-r-md)", sm: "var(--pi-r-sm)" },
    },
  },
  plugins: [],
};
