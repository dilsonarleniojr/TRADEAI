import { colors } from "./colors";
import { shadows } from "./shadows";

export const elevation = {
  base: {
    background: colors.dark.background,
    border: "none",
    shadow: shadows.none,
  },
  surface: {
    background: colors.dark.surface,
    border: `1px solid ${colors.dark.border}`,
    shadow: shadows.sm,
  },
  elevated: {
    background: colors.dark.surfaceElevated,
    border: `1px solid ${colors.dark.border}`,
    shadow: shadows.sm,
  },
} as const;

export type ElevationTokens = typeof elevation;
