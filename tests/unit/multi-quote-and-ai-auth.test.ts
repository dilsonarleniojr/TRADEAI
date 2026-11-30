import { describe, expect, it } from "bun:test";
import {
  isTradableBinanceSpotSymbol,
  normalizeTradingSymbol,
  splitSymbolPair,
} from "@/lib/binance-spot-sync";
import {
  getVertexClaudeRawPredictUrl,
  getVertexOpenAIBaseUrl,
  parseServiceAccountJson,
  toVertexClaudeModel,
  toVertexGeminiModel,
} from "@/lib/ai/vertex-auth";
import { buildGoogleOAuthAuthorizeUrl } from "@/lib/ai/google-oauth";

describe("Multi-Quote Symbol Support & AI Auth (TradeAI Enterprise)", () => {
  it("splitSymbolPair separa corretamente pares USDT, BRL, USDC e BTC", () => {
    expect(splitSymbolPair("BTCUSDT")).toEqual({ base: "BTC", quote: "USDT" });
    expect(splitSymbolPair("USDTBRL")).toEqual({ base: "USDT", quote: "BRL" });
    expect(splitSymbolPair("BTCBRL")).toEqual({ base: "BTC", quote: "BRL" });
    expect(splitSymbolPair("ETHBTC")).toEqual({ base: "ETH", quote: "BTC" });
    expect(splitSymbolPair("BTCUSDC")).toEqual({ base: "BTC", quote: "USDC" });
    expect(splitSymbolPair("GLMUDST")).toEqual({ base: "", quote: "" });
  });

  it("normalizeTradingSymbol evita BRLUSDT e normaliza BRL/TRY/ARS para pares USDT*", () => {
    expect(normalizeTradingSymbol("BRL")).toBe("USDTBRL");
    expect(normalizeTradingSymbol("BRLUSDT")).toBe("USDTBRL");
    expect(normalizeTradingSymbol("btc/brl")).toBe("BTCBRL");
    expect(normalizeTradingSymbol("BTC")).toBe("BTCUSDT");
    expect(normalizeTradingSymbol("ETHBTC")).toBe("ETHBTC");
  });

  it("isTradableBinanceSpotSymbol aceita USDTBRL/BTCBRL e bloqueia símbolos inválidos", () => {
    expect(isTradableBinanceSpotSymbol("USDTBRL", null, new Map(), "BRL")).toBe(true);
    expect(isTradableBinanceSpotSymbol("BTCBRL", null, new Map(), "BRL")).toBe(true);
    expect(isTradableBinanceSpotSymbol("GLMUDST")).toBe(false);
    expect(isTradableBinanceSpotSymbol("NVDABUSDT")).toBe(false);
  });

  it("vertex-auth valida Service Account JSON e resolve modelos/URLs Vertex AI", () => {
    const validSa = JSON.stringify({
      type: "service_account",
      project_id: "tradeai-prod",
      client_email: "bot@tradeai-prod.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\nMOCK\n-----END PRIVATE KEY-----",
    });
    const parsed = parseServiceAccountJson(validSa);
    expect(parsed.project_id).toBe("tradeai-prod");
    expect(toVertexGeminiModel("gemini-2.5-flash")).toBe("google/gemini-2.5-flash");
    expect(toVertexClaudeModel("claude-3-5-sonnet-latest")).toBe("claude-3-5-sonnet-v2@20241022");
    expect(getVertexOpenAIBaseUrl("tradeai-prod", "us-central1")).toContain("/endpoints/openapi");
    expect(getVertexClaudeRawPredictUrl("tradeai-prod", "us-central1", "claude-sonnet-5-5")).toContain(":rawPredict");

    expect(() => parseServiceAccountJson("{}")).toThrow();
  });

  it("buildGoogleOAuthAuthorizeUrl gera URL OAuth2 válida quando Client ID/Secret configurados", () => {
    const url = buildGoogleOAuthAuthorizeUrl("http://localhost:3000", "csrf_state_123", {
      clientId: "test-client-id.apps.googleusercontent.com",
      clientSecret: "test-secret",
    });
    expect(url).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url).toContain("client_id=test-client-id.apps.googleusercontent.com");
    expect(url).toContain("state=csrf_state_123");
    expect(url).toContain("generative-language.retriever");
  });
});
