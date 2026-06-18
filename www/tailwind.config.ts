import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

export default {
  darkMode: ["class"],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}", "./index.html"],
  prefix: "",
  theme: {
    container: { center: true, padding: "0", screens: { "2xl": "1440px" } },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        outline: "hsl(var(--outline))",
        primary: "hsl(var(--primary))",
        secondary: "hsl(var(--secondary))",
        tertiary: "hsl(var(--tertiary))",
        destructive: "hsl(var(--destructive))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        "foreground-variant": "hsl(var(--foreground-variant))",
        surface: "hsl(var(--surface))",
        "surface-variant": "hsl(var(--surface-variant))",
      },
      borderRadius: { lg: "var(--radius)", md: "calc(var(--radius) - 2px)", sm: "calc(var(--radius) - 4px)" },
      fontFamily: { outfit: ["Outfit", "sans-serif"], "space-grotesk": ["Space Grotesk", "sans-serif"] },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
        fadeIn: {
          "0%": { opacity: "0", transform: "translateY(10px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        scaleIn: { "0%": { transform: "scale(0.95)", opacity: "0" }, "100%": { transform: "scale(1)", opacity: "1" } },
        floating: { "0%, 100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-20px)" } },
        bounceChar: {
          "0%, 80%, 100%": { transform: "translateY(0) scale(1)" },
          "20%": { transform: "translateY(-15px) scale(1.1)" },
          "40%": { transform: "translateY(-10px) scale(1.05)" },
        },
        "wave-pulse": { "0%, 100%": { opacity: "0.5" }, "50%": { opacity: "0.7" } },
      },
      animation: {
        "accordion-down": "accordion-down 0.3s ease-in-out",
        "accordion-up": "accordion-up 0.3s ease-in-out",
        "fade-in": "fadeIn 0.7s ease-in-out forwards",
        "scale-in": "scaleIn 0.7s ease-in-out forwards",
        floating: "floating 6s ease-in-out infinite",
        "bounce-char": "bounceChar 1.2s ease-in-out infinite",
        "wave-pulse": "wave-pulse 4s ease-in-out infinite",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
