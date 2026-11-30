export const radius = {
  sm: "6px",
  md: "8px",
  lg: "12px",
  xl: "16px",
  input: "8px",
  button: "8px",
  card: "12px",
  modal: "16px",
} as const;

export type RadiusScale = typeof radius;
