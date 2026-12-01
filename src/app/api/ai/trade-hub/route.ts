import { NextResponse } from "next/server";
import { handleTradeIdeas } from "./trade-hub-ideas";
import { handleTechnicalAnalyst, handleNewsToTrade, handleStrategyTester } from "./trade-hub-analysis";
import { handlePortfolioRisk, handleJournalAnalyzer, handleDailyPlan } from "./trade-hub-portfolio";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { tool, params = {} } = body;

    if (!tool) {
      return NextResponse.json({ success: false, error: "Ferramenta não especificada." }, { status: 400 });
    }

    switch (tool) {
      case "trade_ideas":
        return (await handleTradeIdeas(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "technical_analyst":
        return (await handleTechnicalAnalyst(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "news_to_trade":
        return (await handleNewsToTrade(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "strategy_tester":
        return (await handleStrategyTester(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "portfolio_risk":
        return (await handlePortfolioRisk(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "journal_analyzer":
        return (await handleJournalAnalyzer(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      case "daily_plan":
        return (await handleDailyPlan(params)) ?? NextResponse.json({ success: false, error: "Sem resposta" }, { status: 500 });
      default:
        return NextResponse.json({ success: false, error: `Ferramenta desconhecida: ${tool}` }, { status: 400 });
    }
  } catch (error: any) {
    console.error("[TradeHub API] Error:", error);
    return NextResponse.json({ success: false, error: error?.message || "Erro interno no TradeHub." }, { status: 500 });
  }
}
