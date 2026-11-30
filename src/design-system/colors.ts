export const colors = {
  dark: {
    background: "#09090B",
    surface: "#111113",
    surfaceElevated: "#18181B",
    border: "#27272A",
    textPrimary: "#FAFAFA",
    textSecondary: "#A1A1AA",
    primary: "#3B82F6",
    success: "#22C55E",
    danger: "#EF4444",
    warning: "#F59E0B",
  },
  light: {
    background: "#FAFAFA",
    surface: "#FFFFFF",
    surfaceElevated: "#F4F4F5",
    border: "#E4E4E7",
    textPrimary: "#09090B",
    textSecondary: "#52525B",
    primary: "#3B82F6",
    success: "#16A34A",
    danger: "#DC2626",
    warning: "#D97706",
  },
} as const;

export type ColorTokens = typeof colors;
