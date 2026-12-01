import { useCallback, useEffect, useMemo } from "react";
import { CHART_PADDING } from "./chart-types-and-worker";

export function useChartMouseHandlers(ctx: any) {
  const {
    svgRef, dimensions, chartWidth, chartHeight, priceChartHeight,
    visibleCandles, candleWidth, indexToX, timeToX, priceToY, yToPrice,
    minPrice, maxPrice, priceRange,
    drawingTool, pendingDrawPoint, setPendingDrawPoint, drawings, onDrawingAdd,
    measureAnchor, setMeasureAnchor, candles,
    setTooltip, setDrawMousePos, setActiveStopHuntPopover,
    draggedOrderLine, setDraggedOrderLine, activeBotWithPosition,
    bots, updateBotPosition, addBotLog, symbol,
    structuredLogger, playTakeProfitHitSound, formatTime,
  } = ctx;
  const handleChartClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      if (visibleCandles.length === 0) return;

      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;

      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const candleIndex = Math.floor((mouseX - CHART_PADDING.left) / candleWidth);

      if (candleIndex < 0 || candleIndex >= visibleCandles.length) return;

      const clickedPrice = yToPrice(mouseY);
      const clickedTime = visibleCandles[candleIndex].time;
      const candle = visibleCandles[candleIndex];

      if (drawingTool === 'crosshair') {
        if (!measureAnchor) {
          const ohlc = [
            { level: 'open' as const, price: candle.open },
            { level: 'high' as const, price: candle.high },
            { level: 'low' as const, price: candle.low },
            { level: 'close' as const, price: candle.close },
          ];
          let nearest = ohlc[0];
          let minDiff = Math.abs(clickedPrice - ohlc[0].price);
          for (let i = 1; i < ohlc.length; i++) {
            const diff = Math.abs(clickedPrice - ohlc[i].price);
            if (diff < minDiff) {
              minDiff = diff;
              nearest = ohlc[i];
            }
          }
          const snappedPrice = minDiff < (priceRange * 0.08) ? nearest.price : clickedPrice;
          setMeasureAnchor({
            candle,
            price: snappedPrice,
            x: indexToX(candleIndex),
            y: priceToY(snappedPrice),
          });
        } else {
          setMeasureAnchor(null);
        }
        return;
      }

      if (!onDrawingAdd) return;

      if (drawingTool === 'horizontal') {
        onDrawingAdd({
          id: `hline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          type: 'horizontal',
          price: clickedPrice,
          color: '#fbbf24',
        });
        setPendingDrawPoint(null);
      } else if (drawingTool === 'trendline') {
        if (!pendingDrawPoint) {
          setPendingDrawPoint({ time: clickedTime, price: clickedPrice });
        } else {
          onDrawingAdd({
            id: `trend-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'trendline',
            startTime: pendingDrawPoint.time,
            startPrice: pendingDrawPoint.price,
            endTime: clickedTime,
            endPrice: clickedPrice,
            color: '#06b6d4',
          });
          setPendingDrawPoint(null);
        }
      }
    },
    [drawingTool, onDrawingAdd, visibleCandles, candleWidth, yToPrice, pendingDrawPoint, measureAnchor, priceRange, indexToX, priceToY]
  );

  // Mouse handlers with magnetic crosshair snapping to OHLC
  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      if (visibleCandles.length === 0) return;
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;

      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      // Track mouse position for drawing preview
      if (drawingTool !== 'crosshair') {
        setDrawMousePos({ x: mouseX, y: mouseY });
      }

      // Se estiver arrastando linha de SL ou TP, recalcula preço em tempo real
      if (draggedOrderLine) {
        const newPrice = yToPrice(mouseY);
        setDraggedOrderLine((prev) => (prev ? { ...prev, currentPrice: newPrice } : null));
        return;
      }

      const candleIndex = Math.floor((mouseX - CHART_PADDING.left) / candleWidth);

      if (candleIndex >= 0 && candleIndex < visibleCandles.length) {
        const candle = visibleCandles[candleIndex];
        const mousePrice = yToPrice(mouseY);
        const ohlc = [
          { level: 'open' as const, price: candle.open },
          { level: 'high' as const, price: candle.high },
          { level: 'low' as const, price: candle.low },
          { level: 'close' as const, price: candle.close },
        ];
        let nearest = ohlc[0];
        let minDiff = Math.abs(mousePrice - ohlc[0].price);
        for (let i = 1; i < ohlc.length; i++) {
          const diff = Math.abs(mousePrice - ohlc[i].price);
          if (diff < minDiff) {
            minDiff = diff;
            nearest = ohlc[i];
          }
        }
        const nearestY = priceToY(nearest.price);
        const shouldSnap = Math.abs(nearestY - mouseY) < 30;
        const finalY = shouldSnap ? nearestY : mouseY;
        const snappedPrice = shouldSnap ? nearest.price : mousePrice;
        const snappedField = shouldSnap ? nearest.level : undefined;

        setTooltip({
          candle,
          x: indexToX(candleIndex),
          y: finalY,
          snappedPrice,
          snappedField,
          snappedY: nearestY,
        });
      } else {
        setTooltip(null);
      }
    },
    [visibleCandles, candleWidth, indexToX, priceToY, drawingTool, draggedOrderLine, yToPrice]
  );

  const handleMouseUp = useCallback(() => {
    if (draggedOrderLine) {
      const { botId, type, currentPrice, entryPrice } = draggedOrderLine;
      const targetBot = bots.find((b) => b.id === botId);
      if (targetBot && targetBot.position) {
        if (type === 'TP') {
          updateBotPosition(botId, {
            ...targetBot.position,
            dynamicTakeProfit: currentPrice,
          });
          const gainUsd = (currentPrice - entryPrice) * targetBot.position.quantity;
          structuredLogger.info(
            "RISK_ENGINE",
            `🎯 [DRAG_DROP] Take-Profit de ${symbol} ajustado para $${currentPrice.toFixed(4)} (+$$${gainUsd.toFixed(2)} USD).`,
            { symbol, botId }
          );
        } else {
          updateBotPosition(botId, {
            ...targetBot.position,
            dynamicStopLoss: currentPrice,
          });
          const lossUsd = (currentPrice - entryPrice) * targetBot.position.quantity;
          structuredLogger.warn(
            "RISK_ENGINE",
            `🛡️ [DRAG_DROP] Stop-Loss de ${symbol} ajustado para $${currentPrice.toFixed(4)} ($${lossUsd.toFixed(2)} USD).`,
            { symbol, botId }
          );
        }
      }
      setDraggedOrderLine(null);
    }
  }, [draggedOrderLine, bots, updateBotPosition, symbol]);

  // Ativação do Breakeven Automático Interativo (BE Anchor) por Duplo Clique
  const handleActivateBreakevenAnchor = useCallback((targetBot: any) => {
    if (!targetBot || !targetBot.position) return;
    const entryPrice = targetBot.position.entryPrice;
    const qty = targetBot.position.quantity;

    // Custo estimado de taxas round-trip: 0.10% compra Maker/Taker + 0.10% venda Maker/Taker + 0.05% slippage/buffer = 0.25% líquido
    const roundTripFeePercent = 0.25;
    const bePrice = parseFloat((entryPrice * (1 + roundTripFeePercent / 100)).toFixed(4));
    const estimatedFeesUsd = (entryPrice * qty + bePrice * qty) * 0.001;

    updateBotPosition(targetBot.id, {
      ...targetBot.position,
      dynamicStopLoss: bePrice,
      isBreakEvenArmed: true,
      breakEvenPrice: bePrice,
    });

    try {
      playTakeProfitHitSound();
    } catch {}

    structuredLogger.info(
      "RISK_ENGINE",
      `🛡️ [BE ANCHOR] Stop Loss travado em Breakeven Líquido com Risco Zero para ${symbol} em $${bePrice.toFixed(4)} (+${roundTripFeePercent}% cobrindo ~$${estimatedFeesUsd.toFixed(2)} em taxas).`,
      { symbol, botId: targetBot.id, metadata: { entryPrice, bePrice, roundTripFeePercent, estimatedFeesUsd } }
    );

    addBotLog({
      message: `🛡️ [BE Anchor Ativado] Stop Loss de ${symbol} travado em $${bePrice.toFixed(4)} com Risco Zero (cobrindo taxas round-trip de 0.25%).`,
      type: "info",
      botId: targetBot.id,
      botName: targetBot.name,
    });
  }, [symbol, updateBotPosition, addBotLog]);

  const handleMouseLeave = useCallback(() => {
    setTooltip(null);
    setDrawMousePos(null);
    if (draggedOrderLine) {
      handleMouseUp();
    }
  }, [draggedOrderLine, handleMouseUp]);

  // Clear pending drawing when tool changes
  useEffect(() => {
    setPendingDrawPoint(null);
    setDrawMousePos(null);
  }, [drawingTool]);

  // Price grid lines
  const priceGridLines = useMemo(() => {
    const lines: number[] = [];
    const step = priceRange / 6;
    for (let i = 0; i <= 6; i++) {
      lines.push(minPrice + step * i);
    }
    return lines;
  }, [minPrice, priceRange]);

  // Time labels
  const timeLabels = useMemo(() => {
    if (visibleCandles.length === 0) return [];
    const labels: { x: number; label: string }[] = [];
    const step = Math.max(1, Math.floor(visibleCandles.length / 8));
    for (let i = 0; i < visibleCandles.length; i += step) {
      labels.push({
        x: indexToX(i),
        label: formatTime(visibleCandles[i].time),
      });
    }
    return labels;
  }, [visibleCandles, indexToX]);

  // Fibonacci levels

  return { handleChartClick, handleMouseMove, handleMouseUp, handleActivateBreakevenAnchor, handleMouseLeave, priceGridLines, timeLabels };
}
