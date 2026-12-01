"use client";

interface ApiSettingsDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: React.ReactNode;
}

export const TEST_KEYS_STORAGE = "tradeai_test_saved_keys_v1";

export function loadSavedTestKeys(): {
  binanceKey?: string;
  binanceSecret?: string;
  binanceTestnet?: boolean;
  okxKey?: string;
  okxSecret?: string;
  okxPassphrase?: string;
  okxSimulated?: boolean;
} {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(TEST_KEYS_STORAGE);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveTestKeys(patch: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    const current = loadSavedTestKeys();
    localStorage.setItem(TEST_KEYS_STORAGE, JSON.stringify({ ...current, ...patch }));
  } catch {
    // ignore storage errors
  }
}

