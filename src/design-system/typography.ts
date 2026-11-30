export const typography = {
  fontFamily: {
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
  scale: {
    h1: { fontSize: "32px", fontWeight: 700, lineHeight: "1.2", letterSpacing: "-0.02em" },
    h2: { fontSize: "24px", fontWeight: 600, lineHeight: "1.25", letterSpacing: "-0.015em" },
    h3: { fontSize: "18px", fontWeight: 600, lineHeight: "1.35", letterSpacing: "-0.01em" },
    body: { fontSize: "14px", fontWeight: 400, lineHeight: "1.5" },
    small: { fontSize: "12px", fontWeight: 400, lineHeight: "1.4" },
    label: { fontSize: "12px", fontWeight: 500, lineHeight: "1.3" },
  },
} as const;

export type TypographyTokens = typeof typography;
