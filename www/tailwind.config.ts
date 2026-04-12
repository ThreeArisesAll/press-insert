import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/**
 * Tailwind CSS Configuration
 *
 * This configuration serves as the single source of truth for the design system.
 * All colors reference CSS custom properties defined in index.css for dynamic theming.
 * All animations and keyframes are consolidated here to avoid duplication.
 */
export default {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    "./index.html",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "0",
      screens: {
        "2xl": "1440px",
      },
    },
    extend: {
      /**
       * Color System
       *
       * All colors reference CSS custom properties from index.css using hsl(var(--variable)).
       * This enables dynamic theming and ensures consistency between CSS and Tailwind.
       * Colors automatically adapt to light/dark mode through CSS variable overrides.
       */
      colors: {
        // Border and input colors
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        outline: "hsl(var(--outline))",

        // Primary color palette
        primary: "hsl(var(--primary))",
        secondary: "hsl(var(--secondary))",
        tertiary: "hsl(var(--tertiary))",
        destructive: "hsl(var(--destructive))",

        // Surface and background colors
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        "foreground-variant": "hsl(var(--foreground-variant))",
        surface: "hsl(var(--surface))",
        "surface-variant": "hsl(var(--surface-variant))",
      },
      /**
       * Border Radius System
       *
       * Uses CSS custom property --radius for consistent border radius values.
       * Provides sm, md, lg variants with calculated offsets.
       */
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: {
        outfit: ["Outfit", "sans-serif"],
        "space-grotesk": ["Space Grotesk", "sans-serif"],
      },
      /**
       * Animation System - Keyframes
       *
       * All custom keyframes are defined here to avoid duplication with CSS.
       * These keyframes are used by the animation utilities below.
       */
      keyframes: {
        // Accordion animations for collapsible components
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        // Custom UI animations
        fadeIn: {
          "0%": {
            opacity: "0",
            transform: "translateY(10px)",
          },
          "100%": {
            opacity: "1",
            transform: "translateY(0)",
          },
        },
        scaleIn: {
          "0%": {
            transform: "scale(0.95)",
            opacity: "0",
          },
          "100%": {
            transform: "scale(1)",
            opacity: "1",
          },
        },
        // Decorative animations
        floating: {
          "0%, 100%": {
            transform: "translateY(0)",
          },
          "50%": {
            transform: "translateY(-20px)",
          },
        },
        bounceChar: {
          "0%, 80%, 100%": {
            transform: "translateY(0) scale(1)",
          },
          "20%": {
            transform: "translateY(-15px) scale(1.1)",
          },
          "40%": {
            transform: "translateY(-10px) scale(1.05)",
          },
        },
        // Wave animations
        "wave-pulse": {
          "0%, 100%": { opacity: "0.5" },
          "50%": { opacity: "0.7" },
        },
      },
      /**
       * Animation Utilities
       *
       * These animation classes can be used directly in components.
       * All animations reference the keyframes defined above.
       */
      animation: {
        // Accordion animations
        "accordion-down": "accordion-down 0.3s ease-in-out",
        "accordion-up": "accordion-up 0.3s ease-in-out",
        // Custom UI animations
        "fade-in": "fadeIn 0.7s ease-in-out forwards",
        "scale-in": "scaleIn 0.7s ease-in-out forwards",
        // Decorative animations
        floating: "floating 6s ease-in-out infinite",
        "bounce-char": "bounceChar 1.2s ease-in-out infinite",
        // Wave animations
        "wave-pulse": "wave-pulse 4s ease-in-out infinite",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
