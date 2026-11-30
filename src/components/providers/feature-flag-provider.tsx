"use client";

import React, { createContext, useContext, useMemo } from "react";
import {
  getFeatureFlagsSnapshot,
  type FeatureFlagKey,
  type FeatureFlagsMap,
} from "@/lib/feature-flags";

const FeatureFlagContext = createContext<FeatureFlagsMap>(getFeatureFlagsSnapshot());

export function FeatureFlagProvider({
  children,
  overrides,
}: {
  children: React.ReactNode;
  overrides?: Partial<FeatureFlagsMap>;
}) {
  const flags = useMemo(() => getFeatureFlagsSnapshot(overrides), [overrides]);
  return (
    <FeatureFlagContext.Provider value={flags}>
      {children}
    </FeatureFlagContext.Provider>
  );
}

export function useFeatureFlag(flag: FeatureFlagKey): boolean {
  const flags = useContext(FeatureFlagContext);
  return flags[flag];
}

export function useFeatureFlags(): FeatureFlagsMap {
  return useContext(FeatureFlagContext);
}
