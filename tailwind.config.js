/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  safelist: ["bg-tertiary", "hover:bg-tertiary", "text-tertiary"],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--pi-border))",
        input: "hsl(var(--pi-input))",
        ring: "hsl(var(--pi-ring))",
        background: "hsl(var(--pi-background))",
        foreground: "hsl(var(--pi-foreground))",
        surface: "hsl(var(--pi-surface))",
        "surface-variant": "hsl(var(--pi-surface-variant))",
        "foreground-variant": "hsl(var(--pi-foreground-variant))",
        error: "hsl(var(--pi-error))",
        primary: { DEFAULT: "hsl(var(--pi-primary))", foreground: "hsl(var(--pi-primary-foreground))" },
        secondary: { DEFAULT: "hsl(var(--pi-secondary))", foreground: "hsl(var(--pi-secondary-foreground))" },
        tertiary: { DEFAULT: "hsl(var(--pi-tertiary))", foreground: "hsl(var(--pi-tertiary-foreground))" },
        destructive: { DEFAULT: "hsl(var(--pi-destructive))", foreground: "hsl(var(--pi-destructive-foreground))" },
        muted: { DEFAULT: "hsl(var(--pi-muted))", foreground: "hsl(var(--pi-muted-foreground))" },
        accent: { DEFAULT: "hsl(var(--pi-accent))", foreground: "hsl(var(--pi-accent-foreground))" },
        popover: { DEFAULT: "hsl(var(--pi-popover))", foreground: "hsl(var(--pi-popover-foreground))" },
        card: { DEFAULT: "hsl(var(--pi-card))", foreground: "hsl(var(--pi-card-foreground))" },
      },
      borderRadius: { lg: "var(--pi-radius)", md: "calc(var(--pi-radius) - 2px)", sm: "calc(var(--pi-radius) - 4px)" },
    },
  },
  plugins: [],
};
