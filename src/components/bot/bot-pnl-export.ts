import type { BotRowData } from "./bot-pnl-row-item";

export function exportBotPnLCsv(botRows: BotRowData[], toast: (opts: any) => void) {

    if (botRows.length === 0) {
      toast({ title: "Sem dados", description: "Nenhum robô encontrado para exportar.", variant: "destructive" });
      return;
    }

    const headers = [
      "Ranking",
      "Robô",
      "Par",
      "Estratégia",
      "Status",
      "Classificação",
      "Lucro Bruto (USD)",
      "Perda Bruta (USD)",
      "PnL Líquido (USD)",
      "Trades Fechados",
      "Vitórias",
      "Derrotas",
      "Taxa de Acerto (%)",
      "Fator de Lucro",
      "Score Lucratividade",
      "Posição Aberta",
      "PnL Não Realizado (USD)",
    ];

    const rows = [...botRows]
      .sort((a, b) => a.rank - b.rank)
      .map((r) => [
        `#${r.rank}`,
        r.bot.name,
        r.bot.symbol,
        r.bot.strategy,
        r.bot.active ? (r.hasPosition ? "Em Operação" : "Ativo") : "Pausado",
        r.recommendation === "CHAMPION"
          ? "Top 1 Campeão"
          : r.recommendation === "PROFITABLE"
          ? "Lucrativo (Recomendado)"
          : r.recommendation === "DEFICIT"
          ? "Deficitário (Pausar)"
          : "Neutro/Novo",
        r.grossProfit.toFixed(2),
        r.grossLoss.toFixed(2),
        r.netPnl.toFixed(2),
        r.tradesCount,
        r.winCount,
        r.lossCount,
        r.winRate.toFixed(1),
        r.profitFactor.toFixed(2),
        r.profitScore.toFixed(1),
        r.hasPosition ? "SIM" : "NÃO",
        r.unrealizedPnl.toFixed(2),
      ]);

    const csvContent = [headers.join(","), ...rows.map((row) => row.map((cell) => `"${cell}"`).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `registro_bots_lucro_perda_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast({
      title: "Exportação Concluída",
      description: "O registro consolidado com ranking de lucratividade dos robôs foi baixado com sucesso.",
    });

}
