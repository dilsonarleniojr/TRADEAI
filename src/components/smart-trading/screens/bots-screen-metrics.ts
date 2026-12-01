"use client";
'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { type BotInstance } from '@/lib/store';

import { type BotSemanticState } from '../trading/bot-status-card';

export interface FleetMetricsAggregate {
  activeBotsCount: number;
  inPositionBots: BotInstance[];
  totalRealizedPnl: number;
  totalUnrealizedPnl: number;
  totalTradesCount: number;
  totalWinningTrades: number;
  fleetWinRateFormatted: string;
}

/**
 * Agregação das métricas da frota em passagem única O(N), eliminando múltiplos loops e chamadas de filter/reduce.
 */
export function calculateFleetMetrics(bots: readonly BotInstance[]): FleetMetricsAggregate {
  let activeBotsCount = 0;
  const inPositionBots: BotInstance[] = [];
  let totalRealizedPnl = 0;
  let totalUnrealizedPnl = 0;
  let totalTradesCount = 0;
  let totalWinningTrades = 0;

  for (let i = 0; i < bots.length; i++) {
    const b = bots[i];
    if (b.active) activeBotsCount++;
    if (b.position && b.position.quantity > 0) {
      inPositionBots.push(b);
      if (typeof b.position.unrealizedPnl === 'number') {
        totalUnrealizedPnl += b.position.unrealizedPnl;
      }
    }
    if (b.stats) {
      totalRealizedPnl += b.stats.realizedPnl || 0;
      totalTradesCount += b.stats.totalTrades || 0;
      totalWinningTrades += b.stats.winTrades || 0;
    }
  }

  const winRatePct = totalTradesCount > 0 ? (totalWinningTrades / totalTradesCount) * 100 : 0;
  const fleetWinRateFormatted = totalTradesCount > 0 ? `${winRatePct.toFixed(1)}%` : '0.0%';

  return {
    activeBotsCount,
    inPositionBots,
    totalRealizedPnl,
    totalUnrealizedPnl,
    totalTradesCount,
    totalWinningTrades,
    fleetWinRateFormatted,
  };
}

/**
 * Resolução pura e determinística do estado semântico de um bot com hierarquia estrita de precedência:
 * Circuit Breaker -> Cooldown -> Pausado -> Em Posição -> Aguardando Sinal
 */
export function resolveBotSemanticState(bot: BotInstance): BotSemanticState {
  const lastAction = bot.stats?.lastAction;
  if (lastAction?.includes('Circuit Breaker') || lastAction?.includes('Kill Switch')) {
    return 'circuit_breaker';
  }
  if (lastAction?.includes('Cooldown') || (bot.stats?.lossTrades ?? 0) >= 3) {
    return 'cooldown';
  }
  if (!bot.active || bot.status === 'stopped') {
    return 'paused';
  }
  if (bot.position && bot.position.quantity > 0) {
    return 'active';
  }
  return 'waiting_signal';
}

