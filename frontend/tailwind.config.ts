import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        atlantic: { 950: "#070D1F", 900: "#0B132B", 800: "#1C2541", 700: "#2A3558", 600: "#3A506B" },
        seafoam: { DEFAULT: "#2EC4B6", 300: "#7FE0D6", 600: "#1F9C90" },
        watch: { DEFAULT: "#F59E0B", 300: "#FCD34D" },
        coral: { DEFAULT: "#EF4444", 300: "#FCA5A5" },
      },
      fontFamily: {
        sans: ["ui-sans-serif", "-apple-system", "BlinkMacSystemFont", "Inter", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "JetBrains Mono", "Menlo", "monospace"],
      },
      boxShadow: {
        glass: "0 10px 40px -10px rgba(0,0,0,0.65), inset 0 1px 0 0 rgba(255,255,255,0.04)",
      },
      keyframes: {
        pulseRing: {
          "0%": { transform: "scale(0.6)", opacity: "0.9" },
          "100%": { transform: "scale(2.4)", opacity: "0" },
        },
        slideUp: { "0%": { transform: "translateY(12px)", opacity: "0" }, "100%": { transform: "translateY(0)", opacity: "1" } },
      },
      animation: {
        "pulse-ring": "pulseRing 1.8s cubic-bezier(0.2,0.6,0.4,1) infinite",
        "slide-up": "slideUp 0.25s ease-out",
      },
    },
  },
  plugins: [],
};

export default config;
