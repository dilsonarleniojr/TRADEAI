export type FeatureFlagKey =
  | "ENABLE_AI_TRADING"
  | "ENABLE_VERTEX_AI"
  | "ENABLE_SOCIAL_TRADING"
  | "ENABLE_EXPERIMENTAL_UI"
  | "ENABLE_ADVANCED_SIGNALS"
  | "ENABLE_PAPER_TRADING";

export type FeatureFlagsMap = Record<FeatureFlagKey, boolean>;

const DEFAULT_FEATURE_FLAGS: FeatureFlagsMap = {
  ENABLE_AI_TRADING: true,
  ENABLE_VERTEX_AI: true,
  ENABLE_SOCIAL_TRADING: false,
  ENABLE_EXPERIMENTAL_UI: false,
  ENABLE_ADVANCED_SIGNALS: true,
  ENABLE_PAPER_TRADING: true,
};

function parseEnvFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  return fallback;
}

export function getFeatureFlagsSnapshot(overrides?: Partial<FeatureFlagsMap>): FeatureFlagsMap {
  return {
    ENABLE_AI_TRADING: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_AI_TRADING ?? process.env.ENABLE_AI_TRADING,
      DEFAULT_FEATURE_FLAGS.ENABLE_AI_TRADING
    ),
    ENABLE_VERTEX_AI: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_VERTEX_AI ?? process.env.ENABLE_VERTEX_AI,
      DEFAULT_FEATURE_FLAGS.ENABLE_VERTEX_AI
    ),
    ENABLE_SOCIAL_TRADING: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_SOCIAL_TRADING ?? process.env.ENABLE_SOCIAL_TRADING,
      DEFAULT_FEATURE_FLAGS.ENABLE_SOCIAL_TRADING
    ),
    ENABLE_EXPERIMENTAL_UI: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_EXPERIMENTAL_UI ?? process.env.ENABLE_EXPERIMENTAL_UI,
      DEFAULT_FEATURE_FLAGS.ENABLE_EXPERIMENTAL_UI
    ),
    ENABLE_ADVANCED_SIGNALS: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_ADVANCED_SIGNALS ?? process.env.ENABLE_ADVANCED_SIGNALS,
      DEFAULT_FEATURE_FLAGS.ENABLE_ADVANCED_SIGNALS
    ),
    ENABLE_PAPER_TRADING: parseEnvFlag(
      process.env.NEXT_PUBLIC_ENABLE_PAPER_TRADING ?? process.env.ENABLE_PAPER_TRADING,
      DEFAULT_FEATURE_FLAGS.ENABLE_PAPER_TRADING
    ),
    ...overrides,
  };
}
