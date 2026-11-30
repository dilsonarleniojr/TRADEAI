export const shadows = {
  none: "none",
  sm: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
  focus: "0 0 0 2px rgba(59, 130, 246, 0.35)",
} as const;

export type ShadowTokens = typeof shadows;
