"use client";

import { AI_PROVIDERS, type AIProviderId } from "@/lib/ai/providers";

import { AiSettingsOAuthSection, AiSettingsVertexSection } from "./ai-settings-oauth-vertex";
export interface ProviderStatus {
  id: AIProviderId;
  name?: string;
  vendor?: string;
  configured: boolean;
  active?: boolean;
  keySource: "app" | "env" | "vertex" | "google_oauth" | null;
  authMode?: "google_oauth" | "vertex_oauth" | "api_key" | null;
  envKey: string | null;
  model: string;
}

export interface GoogleOAuthStatus {
  configured: boolean;
  clientConfigured: boolean;
  email: string | null;
}

export interface VertexStatus {
  configured: boolean;
  projectId: string | null;
  location: string;
  clientEmail: string | null;
  source: "app" | "env" | null;
}

export interface SettingsData {
  provider: AIProviderId;
  activeProviders: AIProviderId[];
  multiAiEnabled: boolean;
  providers: ProviderStatus[];
  googleOAuth?: GoogleOAuthStatus;
  vertex?: VertexStatus;
}

export const DEFAULT_SETTINGS: SettingsData = {
  provider: "gemini",
  activeProviders: ["gemini"],
  multiAiEnabled: false,
  providers: AI_PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    vendor: p.vendor,
    model: p.defaultModel,
    configured: false,
    active: p.id === "gemini",
    keySource: null,
    envKey: null,
  })),
};
