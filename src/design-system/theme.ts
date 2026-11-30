import { colors } from "./colors";
import { spacing } from "./spacing";
import { radius } from "./radius";
import { typography } from "./typography";
import { shadows } from "./shadows";
import { elevation } from "./elevation";

export const theme = {
  colors,
  spacing,
  radius,
  typography,
  shadows,
  elevation,
  controls: {
    inputHeight: "40px",
    tableRowHeight: "44px",
    modalWidth: "640px",
    modalPadding: "24px",
    transitionDuration: "150ms",
  },
} as const;

export type TradeAITheme = typeof theme;
