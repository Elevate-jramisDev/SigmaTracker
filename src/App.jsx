import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import "./App.css";

const WALLET_OPTIONS = [
  { key: "tst", label: "TST", address: "0xEd084e26667b5668A17e34391C24f81767F15F2e" },
  { key: "pro", label: "PRO", address: "0xe1c70472413b93FD6FFEDF45869c7AA0A909ACd5" },
];
const DEFAULT_WALLET_OPTION = WALLET_OPTIONS.find(option => option.key === "pro") || WALLET_OPTIONS[0];
const DEFAULT_WALLET = DEFAULT_WALLET_OPTION.address;

const CRYPTO_META = {
  bitcoin: { sym: "₿", col: { bg: "#f7931a22", border: "#f7931a", text: "#f7931a" } },
  btc:     { sym: "₿", col: { bg: "#f7931a22", border: "#f7931a", text: "#f7931a" } },
  ethereum:{ sym: "Ξ", col: { bg: "#627eea22", border: "#627eea", text: "#8899ff" } },
  eth:     { sym: "Ξ", col: { bg: "#627eea22", border: "#627eea", text: "#8899ff" } },
  solana:  { sym: "◎", col: { bg: "#9945ff22", border: "#9945ff", text: "#b06aff" } },
  sol:     { sym: "◎", col: { bg: "#9945ff22", border: "#9945ff", text: "#b06aff" } },
  xrp:     { sym: "✕", col: { bg: "#00aae422", border: "#00aae4", text: "#33bbee" } },
};
const FALLBACK = { sym: "◈", col: { bg: "#ffffff11", border: "#ffffff33", text: "#aaaaaa" } };
const RESULT_FILTERS = ["all", "win", "loss"];
const TIME_OPTIONS = [
  { key: "1h",  label: "1h",   secs: 3600 },
  { key: "4h",  label: "4h",   secs: 4 * 3600 },
  { key: "6h",  label: "6h",   secs: 6 * 3600 },
  { key: "12h", label: "12h",  secs: 12 * 3600 },
  { key: "24h", label: "24h",  secs: 24 * 3600 },
  { key: "7d",  label: "7d",   secs: 7 * 86400 },
  { key: "14d", label: "14d",  secs: 14 * 86400 },
  { key: "30d", label: "30d",  secs: 30 * 86400 },
];
const TIME_FILTER_OPTIONS = [{ key: "all", label: "Todo" }, ...TIME_OPTIONS];
const TIME_OPTIONS_BY_KEY = new Map(TIME_OPTIONS.map(option => [option.key, option]));
const MARKET_TIMEFRAMES = [
  { key: "5m",  label: "5 min", patterns: [/(^|[-_\s])5m($|[-_\s])/, /\b5\s*(min|mins|minute|minutes|minuto|minutos)\b/] },
  { key: "15m", label: "15 min", patterns: [/(^|[-_\s])15m($|[-_\s])/, /\b15\s*(min|mins|minute|minutes|minuto|minutos)\b/] },
  { key: "1h",  label: "1 h", patterns: [/(^|[-_\s])1h($|[-_\s])/, /\b1\s*(h|hr|hrs|hour|hours|hora|horas)\b/, /\bhourly\b/] },
  { key: "4h",  label: "4 h", patterns: [/(^|[-_\s])4h($|[-_\s])/, /\b4\s*(h|hr|hrs|hour|hours|hora|horas)\b/] },
  { key: "1d",  label: "1 dia", patterns: [/(^|[-_\s])1d($|[-_\s])/, /\b1\s*(d|day|days|dia|dias)\b/, /\bdaily\b/] },
];
const OTHER_MARKET_TIMEFRAME = { key: "other", label: "Otros" };
const TRADE_PAGE_LIMIT = 500;
const MAX_TRADE_PAGES = 200;
const MAX_CLOSED_POSITION_PAGES = 200;
const CLOSED_POSITION_BATCH_SIZE = 20;
const MAX_CLOSED_POSITION_BATCH_PAGES = 20;
const API_RETRY_DELAYS_MS = [400, 1200, 2500];
let manualTradesCache;

function normalizeWallet(wallet = "") {
  return wallet.trim().toLowerCase();
}

function normalizeConditionId(conditionId = "") {
  return String(conditionId).trim().toLowerCase();
}

function shortWallet(wallet = "") {
  return wallet ? `${wallet.slice(0, 6)}...${wallet.slice(-4)}` : "";
}

function getWalletOptionByAddress(wallet = "") {
  const normalizedWallet = normalizeWallet(wallet);
  return WALLET_OPTIONS.find(option => normalizeWallet(option.address) === normalizedWallet);
}

function getCrypto(title = "") {
  const t = title.toLowerCase();
  for (const [key, meta] of Object.entries(CRYPTO_META)) {
    if (t.includes(key)) return { key, ...meta };
  }
  return { key: "other", ...FALLBACK };
}

function normalizeText(value = "") {
  return String(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function getMarketTimeframe(market = {}) {
  const source = normalizeText([market.slug, market.eventSlug, market.title].filter(Boolean).join(" "));
  return MARKET_TIMEFRAMES.find(option => option.patterns.some(pattern => pattern.test(source))) || OTHER_MARKET_TIMEFRAME;
}

function createMarketStats(extra = {}) {
  return { pnl: 0, grossPnl: 0, fees: 0, cost: 0, wins: 0, total: 0, ...extra };
}

function addMarketStats(stats, market) {
  stats.pnl += market.pnl;
  stats.grossPnl += market.grossPnl;
  stats.fees += market.totalFees;
  stats.cost += market.buyCost;
  stats.total++;
  if (market.pnl > 0) stats.wins++;
}

function getClosedPositionCost(position = {}) {
  const entryCost = Number(position.entryCostUsdc);
  if (position.entryCostUsdc != null && Number.isFinite(entryCost)) return entryCost;
  const totalBought = Number(position.totalBought) || 0;
  const avgPrice = Number(position.avgPrice) || 0;
  return totalBought * avgPrice;
}

function groupClosedPositionsByMarket(closedPositions = []) {
  const map = new Map();
  for (const position of closedPositions) {
    const id = normalizeConditionId(position.conditionId);
    if (!id) continue;
    if (!map.has(id)) {
      map.set(id, {
        positions: [],
        realizedPnl: 0,
        costBasis: 0,
        exitValue: 0,
        totalBought: 0,
        winningOutcomes: [],
        lastSettlementTs: 0,
      });
    }
    const entry = map.get(id);
    const realizedPnl = Number(position.realizedPnl);
    const totalBought = Number(position.totalBought) || 0;
    const curPrice = Number(position.curPrice);
    const timestamp = Number(position.timestamp) || 0;

    entry.positions.push(position);
    if (Number.isFinite(realizedPnl)) entry.realizedPnl += realizedPnl;
    entry.costBasis += getClosedPositionCost(position);
    entry.totalBought += totalBought;
    if (Number.isFinite(curPrice)) entry.exitValue += totalBought * curPrice;
    if (curPrice >= 0.99 && position.outcome) entry.winningOutcomes.push(position.outcome);
    if (timestamp > entry.lastSettlementTs) entry.lastSettlementTs = timestamp;
  }
  return map;
}

function groupByMarket(trades, closedPositions = []) {
  const map = new Map();
  const closedByMarket = groupClosedPositionsByMarket(closedPositions);
  for (const t of trades) {
    const id = (normalizeConditionId(t.conditionId) || String(t.transactionHash || `${t.asset || "market"}-${t.timestamp || 0}`).toLowerCase());
    if (!map.has(id)) {
      map.set(id, {
        ...t,
        conditionId: id,
        slug: t.slug,
        buyCost: 0, sellRevenue: 0,
        totalFees: 0,
        totalBuySize: 0, totalSellSize: 0,
        numBuys: 0, numSells: 0,
        trades: [], lastTs: 0, firstTs: Infinity, icon: t.icon,
        firstBuy: null, hasManual: false,
      });
    }
    const m = map.get(id);
    const size = Number(t.size) || 0;
    const price = Number(t.price) || 0;
    const timestamp = Number(t.timestamp) || 0;
    const val = size * price;
    const fee = val * ((Number(t.feeRateBps) || 0) / 10000);
    m.totalFees += fee;
    if (t.side === "BUY") {
      m.buyCost += val;
      m.totalBuySize += size;
      m.numBuys++;
      if (!m.firstBuy) m.firstBuy = t;
    } else {
      m.sellRevenue += val;
      m.totalSellSize += size;
      m.numSells++;
    }
    m.trades.push(t);
    if (timestamp > m.lastTs) m.lastTs = timestamp;
    if (timestamp < m.firstTs) m.firstTs = timestamp;
    if (!m.icon && t.icon) m.icon = t.icon;
    if (t._manual) {
      m.hasManual = true;
      m.manualWalletLabel = t._manualWalletLabel || m.manualWalletLabel;
    }
  }
  return Array.from(map.values()).map(m => {
    const settlement   = closedByMarket.get(m.conditionId);
    const tradeGrossPnl = m.sellRevenue - m.buyCost;
    const tradePnl     = tradeGrossPnl - m.totalFees;
    const hasSettlement = settlement && Number.isFinite(settlement.realizedPnl);
    const pnl          = hasSettlement ? settlement.realizedPnl : tradePnl;
    const grossPnl     = hasSettlement ? settlement.realizedPnl + m.totalFees : tradeGrossPnl;
    const costBasis    = m.buyCost > 0 ? m.buyCost : settlement?.costBasis || 0;
    const pct          = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
    const feeImpact    = grossPnl > 0 ? (m.totalFees / grossPnl) * 100 : 0;
    const avgEntryPrice = m.totalBuySize  > 0 ? m.buyCost      / m.totalBuySize  : 0;
    const avgExitPrice  = m.totalSellSize > 0 ? m.sellRevenue  / m.totalSellSize : settlement?.totalBought > 0 ? settlement.exitValue / settlement.totalBought : 0;
    const totalTrades  = m.numBuys + m.numSells;
    const avgTradeSize = totalTrades > 0 ? (m.totalBuySize + m.totalSellSize) / totalTrades : 0;
    const duration     = (m.firstTs < Infinity && m.lastTs > m.firstTs) ? m.lastTs - m.firstTs : 0;
    const sortedTrades = [...m.trades].sort((a, b) => a.timestamp - b.timestamp);
    return { ...m, grossPnl, pnl, pct, feeImpact, avgEntryPrice, avgExitPrice, avgTradeSize, duration, sortedTrades, settlement, hasSettlement, crypto: getCrypto(m.title), marketTimeframe: getMarketTimeframe(m) };
  }).sort((a, b) => b.lastTs - a.lastTs);
}

function getDashboardStats(markets, trades) {
  const coinsByKey = {};
  let totalPnl = 0;
  let totalGrossPnl = 0;
  let totalFees = 0;
  let totalCost = 0;
  let winners = 0;
  let losers = 0;
  let winsPnl = 0;
  let lossesPnl = 0;
  let bestMarket = null;
  let worstMarket = null;
  let streak = 0;
  let streakType = null;
  let streakOpen = true;

  for (const m of markets) {
    totalPnl += m.pnl;
    totalGrossPnl += m.grossPnl;
    totalFees += m.totalFees;
    totalCost += m.buyCost;

    if (m.pnl > 0) {
      winners++;
      winsPnl += m.pnl;
    } else if (m.pnl < 0) {
      losers++;
      lossesPnl += m.pnl;
    }

    if (!bestMarket || m.pnl > bestMarket.pnl) bestMarket = m;
    if (!worstMarket || m.pnl < worstMarket.pnl) worstMarket = m;

    if (streakOpen && m.pnl !== 0) {
      const type = m.pnl > 0 ? "win" : "loss";
      if (!streakType) {
        streakType = type;
        streak = 1;
      } else if (type === streakType) {
        streak++;
      } else {
        streakOpen = false;
      }
    }

    const key = m.crypto.key;
    if (!coinsByKey[key]) coinsByKey[key] = createMarketStats({ key, marketsByKey: {} });
    const coin = coinsByKey[key];
    addMarketStats(coin, m);

    const timeframe = m.marketTimeframe;
    if (!coin.marketsByKey[timeframe.key]) {
      coin.marketsByKey[timeframe.key] = createMarketStats({ key: timeframe.key, label: timeframe.label });
    }
    addMarketStats(coin.marketsByKey[timeframe.key], m);
  }

  const total = winners + losers;
  const totalPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
  const globalFeeImpact = totalGrossPnl > 0 ? (totalFees / totalGrossPnl) * 100 : 0;
  const winrate = total > 0 ? (winners / total) * 100 : 0;
  const avgWin = winners > 0 ? winsPnl / winners : 0;
  const avgLoss = losers > 0 ? Math.abs(lossesPnl / losers) : 0;
  const grossLoss = Math.abs(lossesPnl);
  const profitFactor = grossLoss > 0 ? winsPnl / grossLoss : winsPnl > 0 ? Infinity : 0;
  const walletBalance = trades.reduce((acc, t) =>
    acc + (t.side === "BUY" ? -((Number(t.size) || 0) * (Number(t.price) || 0)) : (Number(t.size) || 0) * (Number(t.price) || 0)), 0);
  const streakLabel = streakType === "win"
    ? `🔥 ${streak} ganadas`
    : streakType === "loss"
    ? `❄️ ${streak} perdidas`
    : "-";

  return {
    coins: Object.values(coinsByKey).map(coin => ({
      ...coin,
      markets: [...MARKET_TIMEFRAMES, OTHER_MARKET_TIMEFRAME]
        .map(option => coin.marketsByKey[option.key])
        .filter(Boolean),
    })),
    totalPnl,
    totalGrossPnl,
    totalFees,
    totalCost,
    totalPct,
    globalFeeImpact,
    winners,
    losers,
    winrate,
    avgWin,
    avgLoss,
    profitFactor,
    maxWin: bestMarket?.pnl ?? 0,
    maxLoss: worstMarket?.pnl ?? 0,
    streakType,
    streakLabel,
    walletBalance,
  };
}

const fmtNum   = (n, decimals) => {
  const [intPart, decPart] = Math.abs(n).toFixed(decimals).split(".");
  return (n < 0 ? "-" : "") + intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + decPart;
};
const fmt      = n => (n >= 0 ? "+" : "") + fmtNum(n, 3);
const fmtPct   = n => (n >= 0 ? "+" : "") + fmtNum(Math.abs(n), 1).replace(/^-/, "") + "%";
const fmtDate  = ts => new Date(ts * 1000).toLocaleDateString("es-ES", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const fmtDuration = secs => {
  if (!secs || secs <= 0) return "< 1m";
  if (secs < 60)    return `${secs}s`;
  if (secs < 3600)  return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
  return `${Math.floor(secs / 86400)}d ${Math.floor((secs % 86400) / 3600)}h`;
};

async function fetchManualFromRepo() {
  if (manualTradesCache) return manualTradesCache;
  manualTradesCache = (async () => {
  try {
    const res = await fetch("/manual-trades.json");
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch { return []; }
  })();
  return manualTradesCache;
}

function getTradesFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.trades)) return payload.trades;
  if (Array.isArray(payload?.data)) return payload.data.map(trade => ({
    ...trade,
    conditionId: trade.conditionId ?? trade.condition_id,
    transactionHash: trade.transactionHash ?? trade.transaction_hash,
    asset: trade.asset ?? trade.token_id,
    proxyWallet: trade.proxyWallet ?? trade.proxy_wallet,
    eventSlug: trade.eventSlug ?? trade.event_slug,
    feeRateBps: trade.feeRateBps ?? trade.fee_rate_bps ?? 0,
  }));
  return null;
}

function getClosedPositionsFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.positions)) return payload.positions;
  if (Array.isArray(payload?.data)) return payload.data.map(position => ({
    ...position,
    conditionId: position.conditionId ?? position.condition_id,
    asset: position.asset ?? position.token_id,
    realizedPnl: position.realizedPnl ?? position.realized_pnl,
    entryCostUsdc: position.entryCostUsdc ?? position.entry_cost_usdc,
    totalBought: position.totalBought ?? position.total_size,
    avgPrice: position.avgPrice ?? position.avg_price,
    curPrice: position.curPrice ?? position.current_price,
    timestamp: position.timestamp ?? position.last_event_at,
  }));
  return null;
}

function getUniqueConditionIds(trades) {
  return [...new Set(trades.map(t => normalizeConditionId(t.conditionId)).filter(Boolean))];
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function getTradeFingerprint(trade = {}) {
  return [
    trade.transactionHash,
    trade.logIndex,
    trade.timestamp,
    trade.conditionId,
    trade.asset,
    trade.side,
    trade.size,
    trade.price,
  ].map(value => String(value ?? "")).join("|");
}

function getPageFingerprint(page) {
  if (page.length === 0) return "empty";
  return `${page.length}:${getTradeFingerprint(page[0])}:${getTradeFingerprint(page[page.length - 1])}`;
}

function getPositionFingerprint(position = {}) {
  return [
    position.conditionId,
    position.asset,
    position.outcome,
    position.timestamp,
    position.realizedPnl,
    position.curPrice,
  ].map(value => String(value ?? "")).join("|");
}

function getPositionPageFingerprint(page) {
  if (page.length === 0) return "empty";
  return `${page.length}:${getPositionFingerprint(page[0])}:${getPositionFingerprint(page[page.length - 1])}`;
}

function isTransientHttpStatus(status) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timeoutId);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

async function fetchJsonWithRetry(url, { signal, label }) {
  let lastError;
  for (let attempt = 0; attempt <= API_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(url, { signal });
      if (res.ok) return res.json();
      if (!isTransientHttpStatus(res.status) || attempt === API_RETRY_DELAYS_MS.length) {
        const detail = await res.text();
        throw new Error(`${label} HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
      }
      lastError = new Error(`${label} HTTP ${res.status}`);
    } catch (error) {
      if (error.name === "AbortError" || attempt === API_RETRY_DELAYS_MS.length) throw error;
      lastError = error;
    }
    await sleep(API_RETRY_DELAYS_MS[attempt], signal);
  }
  throw lastError || new Error(`${label} sin respuesta`);
}

function dedupeClosedPositions(positions) {
  const map = new Map();
  for (const position of positions) {
    map.set(getPositionFingerprint(position), position);
  }
  return [...map.values()];
}

async function fetchPolymarketTrades(wallet, { signal, onPage, start = 1 } = {}) {
  const allTrades = [];
  const seenPages = new Set();
  let cursor = "";

  for (let page = 1; page <= MAX_TRADE_PAGES; page++) {
    const params = new URLSearchParams({
      user: wallet,
      limit: String(TRADE_PAGE_LIMIT),
      start: String(start),
    });
    if (cursor) params.set("cursor", cursor);
    const res = await fetch(`/api/polymarket/v2/trades?${params}`, { signal });
    if (!res.ok) throw new Error(`Polymarket Data API v2 HTTP ${res.status}: ${await res.text()}`);

    const payload = await res.json();
    const pageTrades = getTradesFromPayload(payload);
    if (!pageTrades) throw new Error("Respuesta inesperada de Polymarket API");

    const fingerprint = getPageFingerprint(pageTrades);
    if (pageTrades.length > 0 && seenPages.has(fingerprint)) {
      throw new Error(`Polymarket API devolvió una página repetida en página ${page}`);
    }
    seenPages.add(fingerprint);

    allTrades.push(...pageTrades);
    onPage?.({ page, loaded: allTrades.length });

    cursor = payload?.pagination?.next_cursor || "";
    if (!cursor) return allTrades;
  }

  throw new Error(`Historico incompleto: limite de seguridad alcanzado con ${allTrades.length} trades`);
}

async function fetchPolymarketTradesForDate(wallet, dateKey, options = {}) {
  const start = Math.floor(new Date(`${dateKey}T00:00:00`).getTime() / 1000);
  const trades = await fetchPolymarketTrades(wallet, { ...options, start });
  return trades.filter(trade => getMarketDateKey(Number(trade.timestamp) || 0) === dateKey);
}

async function fetchClosedPositionsByWallet(wallet, conditionIds, { signal, onBatch } = {}) {
  if (conditionIds.length === 0) return [];

  const closedPositions = [];
  const conditionSet = new Set(conditionIds);
  const seenPages = new Set();
  let cursor = "";

  for (let page = 1; page <= MAX_CLOSED_POSITION_PAGES; page++) {
    const params = new URLSearchParams({
      user: wallet,
      status: "CLOSED",
      limit: "500",
      sort_by: "TIMESTAMP",
      sort_direction: "DESC",
    });
    if (cursor) params.set("cursor", cursor);
    const payload = await fetchJsonWithRetry(`/api/polymarket/v2/positions?${params}`, {
      signal,
      label: `Polymarket Data API v2 posiciones cerradas página ${page}`,
    });
    const pagePositions = getClosedPositionsFromPayload(payload);
    if (!pagePositions) throw new Error("Respuesta inesperada de Polymarket closed-positions");

    const fingerprint = getPositionPageFingerprint(pagePositions);
    if (pagePositions.length > 0 && seenPages.has(fingerprint)) {
      throw new Error(`Polymarket closed-positions devolvió una página repetida en página ${page}`);
    }
    seenPages.add(fingerprint);

    closedPositions.push(...pagePositions.filter(position => conditionSet.has(normalizeConditionId(position.conditionId))));
    onBatch?.({ page, loaded: closedPositions.length, mode: "wallet" });

    cursor = payload?.pagination?.next_cursor || "";
    if (!cursor) return closedPositions;
  }

  throw new Error(`Historico de posiciones cerradas incompleto: limite de seguridad alcanzado con ${closedPositions.length} posiciones`);
}

async function fetchClosedPositionsByMarkets(wallet, conditionIds, { signal, onBatch } = {}) {
  if (conditionIds.length === 0) return [];

  const closedPositions = [];
  const batches = chunkArray(conditionIds, CLOSED_POSITION_BATCH_SIZE);

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const batch = batches[batchIndex];
    let cursor = "";

    for (let page = 1; page <= MAX_CLOSED_POSITION_BATCH_PAGES; page++) {
      const params = new URLSearchParams({
        user: wallet,
        condition: batch.join(","),
        status: "CLOSED",
        limit: "500",
        sort_by: "TIMESTAMP",
        sort_direction: "DESC",
      });
      if (cursor) params.set("cursor", cursor);
      const payload = await fetchJsonWithRetry(`/api/polymarket/v2/positions?${params}`, {
        signal,
        label: `Polymarket Data API v2 posiciones cerradas fallback lote ${batchIndex + 1}/${batches.length}`,
      });
      const pagePositions = getClosedPositionsFromPayload(payload);
      if (!pagePositions) throw new Error("Respuesta inesperada de Polymarket closed-positions fallback");

      closedPositions.push(...pagePositions);
      onBatch?.({ page, loaded: closedPositions.length, mode: "markets", batch: batchIndex + 1, batches: batches.length });

      cursor = payload?.pagination?.next_cursor || "";
      if (!cursor) break;
      if (page === MAX_CLOSED_POSITION_BATCH_PAGES) {
        throw new Error("Historico de posiciones cerradas por mercados incompleto: limite de seguridad alcanzado");
      }
    }
  }

  return closedPositions;
}

async function fetchPolymarketClosedPositions(wallet, conditionIds, { signal, onBatch } = {}) {
  try {
    return dedupeClosedPositions(await fetchClosedPositionsByWallet(wallet, conditionIds, { signal, onBatch }));
  } catch (walletError) {
    if (walletError.name === "AbortError") throw walletError;
  }

  try {
    return dedupeClosedPositions(await fetchClosedPositionsByMarkets(wallet, conditionIds, { signal, onBatch }));
  } catch (marketError) {
    if (marketError.name === "AbortError") throw marketError;
    return [];
  }
}

function getManualTradesForWallet(wallet, repoTrades) {
  const normalizedWallet = normalizeWallet(wallet);
  const walletOption = getWalletOptionByAddress(wallet);
  return repoTrades
    .filter(t => t.proxyWallet && normalizeWallet(t.proxyWallet) === normalizedWallet)
    .map(t => ({ ...t, _manual: true, _manualWalletLabel: walletOption?.label || shortWallet(wallet) }));
}

function getDateInputValue(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getMarketDateKey(timestampSecs) {
  return getDateInputValue(new Date(timestampSecs * 1000));
}

function filterTradesByDate(trades, dateKey) {
  return trades.filter(trade => getMarketDateKey(Number(trade.timestamp) || 0) === dateKey);
}

function formatOkxAmount(value, decimals = 8) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const sign = number < 0 ? "-" : "";
  const [whole, fraction = ""] = Math.abs(number).toFixed(decimals).split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const trimmedFraction = fraction.replace(/0+$/, "");
  return `${sign}${groupedWhole}${trimmedFraction ? `,${trimmedFraction}` : ""}`;
}

function getOkxQuoteCurrency(instId = "") {
  return String(instId).split("-")[1] || "USD";
}

function formatEurEquivalent(amount, currency, eurRates) {
  const rate = Number(eurRates?.rates?.[currency]);
  const value = Number(amount);
  if (!Number.isFinite(value) || !Number.isFinite(rate) || rate <= 0) return null;
  return `≈ ${formatOkxAmount(value * rate, 2)} €`;
}

function OkxPriceBadge({ label, price, currency, eurRates, delta, favorable }) {
  if (!Number.isFinite(Number(price)) || Number(price) <= 0) return null;
  const isExit = label.toLowerCase().includes("salida");
  const isMark = label.toLowerCase().includes("mark");
  const color = isExit ? "#c4b5fd" : isMark ? "#7dd3fc" : "#4ade80";
  const background = isExit ? "#4c1d9544" : isMark ? "#0c4a6e44" : "#14532d44";
  const border = isExit ? "#7c3aed66" : isMark ? "#0ea5e966" : "#22c55e66";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap", borderRadius: 5, border: `1px solid ${border}`, background, padding: "4px 8px", fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
      <span style={{ color, textTransform: "uppercase", fontSize: 9, letterSpacing: ".04em" }}>{label}</span>
      <span style={{ color: "#e2e8f0" }}>{formatOkxAmount(price, 6)} {currency}</span>
      {delta != null && <span style={{ color: favorable ? "#4ade80" : "#f87171" }}>{Number(delta) > 0 ? "+" : ""}{formatOkxAmount(delta, 6)} {currency}</span>}
      <span style={{ color: "#cbd5e1", fontSize: 10, fontWeight: 500 }}>{formatEurEquivalent(price, currency, eurRates) || "€ n/d"}</span>
    </span>
  );
}

function summarizeOkxPnl(openPositions, closedPositions) {
  const currencies = new Map();
  const add = (position, amountField, ratioField, kind) => {
    const amount = Number(position[amountField]);
    if (!Number.isFinite(amount)) return;
    const currency = position.ccy || position.settleCcy || "—";
    if (!currencies.has(currency)) currencies.set(currency, { currency, realized: 0, unrealized: 0, basis: 0 });
    const summary = currencies.get(currency);
    summary[kind] += amount;
    const ratio = Number(position[ratioField]);
    if (Number.isFinite(ratio) && ratio !== 0) summary.basis += Math.abs(amount / ratio);
  };
  dedupeOkxClosedPositions(closedPositions).forEach(position => add(position, "realizedPnl", "pnlRatio", "realized"));
  openPositions.forEach(position => add(position, "upl", "uplRatio", "unrealized"));
  return [...currencies.values()].map(summary => ({
    ...summary,
    total: summary.realized + summary.unrealized,
    percentage: summary.basis > 0 ? ((summary.realized + summary.unrealized) / summary.basis) * 100 : null,
  }));
}

function dedupeOkxClosedPositions(positions) {
  const latest = new Map();
  for (const position of positions) {
    const key = `${position.posId || position.instId}:${position.cTime || position.uTime}`;
    const previous = latest.get(key);
    if (!previous || Number(position.uTime) > Number(previous.uTime)) latest.set(key, position);
  }
  return [...latest.values()].sort((a, b) => Number(b.uTime) - Number(a.uTime));
}

function okxOrderStateLabel(state) {
  return ({ filled: "Completada", canceled: "Cancelada", mmp_canceled: "Cancelada", live: "Activa", partially_filled: "Parcial" })[state] || state || "—";
}

function getOkxOrderRole(order) {
  const side = String(order.side || "").toLowerCase();
  const positionSide = String(order.posSide || "").toLowerCase();
  if (order.reduceOnly === true || order.reduceOnly === "true") return "Salida";
  if (positionSide === "long") return side === "sell" ? "Salida" : "Entrada";
  if (positionSide === "short") return side === "buy" ? "Salida" : "Entrada";
  return null;
}

function getOkxPositionDirection(position) {
  const explicit = String(position.direction || position.posSide || "").toLowerCase();
  if (explicit === "long" || explicit === "short") return explicit;
  return Number(position.pos) < 0 ? "short" : "long";
}

function getOkxPriceMove(entry, current, direction) {
  const delta = Number(current) - Number(entry);
  if (!Number.isFinite(delta)) return { delta: null, favorable: null };
  return { delta, favorable: direction === "short" ? delta < 0 : delta > 0 };
}


export default function App() {
  const [selectedExchange, setSelectedExchange] = useState("polymarket");
  const [okxBots, setOkxBots] = useState([]);
  const [okxOrders, setOkxOrders] = useState([]);
  const [okxPendingOrders, setOkxPendingOrders] = useState([]);
  const [okxOpenPositions, setOkxOpenPositions] = useState([]);
  const [okxClosedPositions, setOkxClosedPositions] = useState([]);
  const [okxCursor, setOkxCursor] = useState({ orders: {}, closedPositions: null });
  const [okxHasMoreOrders, setOkxHasMoreOrders] = useState(false);
  const [okxHasMoreClosedPositions, setOkxHasMoreClosedPositions] = useState(false);
  const [okxMoreLoading, setOkxMoreLoading] = useState(false);
  const [okxView, setOkxView] = useState("orders");
  const [okxLoading, setOkxLoading] = useState(false);
  const [okxError, setOkxError] = useState(null);
  const [okxEurRates, setOkxEurRates] = useState(null);
  const [selectedWalletKey, setSelectedWalletKey] = useState(DEFAULT_WALLET_OPTION.key);
  const [trades,   setTrades]   = useState([]);
  const [closedPositions, setClosedPositions] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [loadStatus, setLoadStatus] = useState("");
  const [error,    setError]    = useState(null);
  const [filter,     setFilter]     = useState("all");
  const [expanded,   setExpanded]   = useState({});
  const [tokensOpen,   setTokensOpen]   = useState(false);
  const [summaryOpen,  setSummaryOpen]  = useState(false);
  const [timeFilter, setTimeFilter] = useState("all");
  const [timeAnchorSecs, setTimeAnchorSecs] = useState(0);
  const [dataScope, setDataScope] = useState("today");

  // ── Trades manuales (cargados desde /manual-trades.json) ──
  const [manualTrades, setManualTrades] = useState([]);

  const defaultDate = getDateInputValue();
  const [filterDateFrom, setFilterDateFrom] = useState(defaultDate);
  const [filterDateTo, setFilterDateTo] = useState(defaultDate);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef(null);

  function selectTimeFilter(key) {
    setTimeFilter(key);
    if (key !== "all") {
      setTimeAnchorSecs(Math.floor(new Date().getTime() / 1000));
      setFilterDateFrom("");
      setFilterDateTo("");
    }
  }
  function selectDateFrom(val) {
    setFilterDateFrom(val);
    setFilterDateTo(current => (val && current && current < val ? val : current));
    if (val || filterDateTo) setTimeFilter("all");
  }
  function selectDateTo(val) {
    setFilterDateTo(val);
    setFilterDateFrom(current => (val && current && current > val ? val : current));
    if (filterDateFrom || val) setTimeFilter("all");
  }
  function clearDateRange() {
    setFilterDateFrom("");
    setFilterDateTo("");
    setTimeFilter("all");
  }

  const toggleExpand = id => setExpanded(prev => ({ ...prev, [id]: !prev[id] }));

  const [copiedId, setCopiedId] = useState(null);
  function copyTitle(e, conditionId, title) {
    e.stopPropagation();
    navigator.clipboard.writeText(title).then(() => {
      setCopiedId(conditionId);
      setTimeout(() => setCopiedId(id => id === conditionId ? null : id), 1500);
    });
  }

  // Trades fusionados (API + manuales del repositorio)
  const allTrades = useMemo(() => [...trades, ...manualTrades], [trades, manualTrades]);
  const selectedWallet = useMemo(
    () => WALLET_OPTIONS.find(option => option.key === selectedWalletKey) || DEFAULT_WALLET_OPTION,
    [selectedWalletKey],
  );

  const load = useCallback(async (addr, { initial = false, scope = "today" } = {}) => {
    const wallet = normalizeWallet(addr);
    const todayKey = getDateInputValue();
    const requestId = loadSeqRef.current + 1;
    loadSeqRef.current = requestId;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    if (!initial) {
      setLoading(true);
      setError(null);
    }
    const isHistory = scope === "history";
    setDataScope(scope);
    setLoadStatus(isHistory ? "Cargando historico de trades..." : "Cargando trades de hoy...");
    try {
      const [apiTrades, repoTrades] = await Promise.all([
        isHistory
          ? fetchPolymarketTrades(wallet, {
            signal: controller.signal,
            onPage: ({ page, loaded }) => {
              if (loadSeqRef.current === requestId) {
                setLoadStatus(`Cargando historico: ${loaded} trades en ${page} paginas...`);
              }
            },
          })
          : fetchPolymarketTradesForDate(wallet, todayKey, {
            signal: controller.signal,
            onPage: ({ page, loaded }) => {
              if (loadSeqRef.current === requestId) {
                setLoadStatus(`Cargando hoy: ${loaded} trades en ${page} paginas...`);
              }
            },
          }),
        fetchManualFromRepo(),
      ]);
      const walletManualTrades = getManualTradesForWallet(wallet, repoTrades);
      const scopedManualTrades = isHistory ? walletManualTrades : filterTradesByDate(walletManualTrades, todayKey);
      const conditionIds = getUniqueConditionIds([...apiTrades, ...scopedManualTrades]);
      const apiClosedPositions = await fetchPolymarketClosedPositions(wallet, conditionIds, {
        signal: controller.signal,
        onBatch: ({ page, loaded, mode, batch, batches }) => {
          if (loadSeqRef.current === requestId) {
            const sourceLabel = mode === "markets" ? `fallback ${batch}/${batches}` : `${page} paginas`;
            setLoadStatus(`Cargando resultados oficiales: ${loaded} posiciones en ${sourceLabel}...`);
          }
        },
      });
      if (loadSeqRef.current !== requestId) return;
      setTrades(Array.isArray(apiTrades) ? apiTrades : []);
      setManualTrades(scopedManualTrades);
      setClosedPositions(apiClosedPositions);
    } catch (e) {
      if (e.name !== "AbortError" && loadSeqRef.current === requestId) {
        setError(e.message);
      }
    } finally {
      if (loadAbortRef.current === controller) loadAbortRef.current = null;
      if (loadSeqRef.current === requestId) {
        setLoading(false);
        setLoadStatus("");
      }
    }
  }, []);

  const loadOkxBots = useCallback(async () => {
    setOkxLoading(true);
    setOkxError(null);
    try {
      const response = await fetch("/api/okx-bots");
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `OKX API HTTP ${response.status}`);
      setOkxOrders(payload.orders || []);
      setOkxPendingOrders(payload.pendingOrders || []);
      setOkxOpenPositions(payload.openPositions || []);
      setOkxClosedPositions(dedupeOkxClosedPositions(payload.closedPositions || []));
      setOkxBots(Array.isArray(payload.bots) ? payload.bots : []);
      setOkxEurRates(payload.eurRates || null);
      setOkxCursor(payload.cursor || { orders: {}, closedPositions: "done" });
      setOkxHasMoreOrders(Boolean(payload.hasMoreOrders));
      setOkxHasMoreClosedPositions(Boolean(payload.hasMoreClosedPositions));
    } catch (e) {
      setOkxError(e.message);
    } finally {
      setOkxLoading(false);
    }
  }, []);

  const loadMoreOkxHistory = useCallback(async () => {
    setOkxMoreLoading(true);
    setOkxError(null);
    try {
      const params = new URLSearchParams({ cursor: JSON.stringify(okxCursor) });
      const response = await fetch(`/api/okx-bots?${params}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `OKX API HTTP ${response.status}`);
      setOkxOrders(current => {
        const byId = new Map(current.map(order => [order.ordId, order]));
        (payload.orders || []).forEach(order => byId.set(order.ordId, order));
        return [...byId.values()].sort((a, b) => Number(b.cTime) - Number(a.cTime));
      });
      setOkxClosedPositions(current => {
        const byId = new Map(dedupeOkxClosedPositions(current).map(position => [`${position.posId}:${position.cTime}`, position]));
        (payload.closedPositions || []).forEach(position => byId.set(`${position.posId}:${position.cTime}`, position));
        return dedupeOkxClosedPositions([...byId.values()]);
      });
      setOkxCursor(payload.cursor || okxCursor);
      if (payload.eurRates) setOkxEurRates(payload.eurRates);
      setOkxHasMoreOrders(Boolean(payload.hasMoreOrders));
      setOkxHasMoreClosedPositions(Boolean(payload.hasMoreClosedPositions));
    } catch (e) {
      setOkxError(e.message);
    } finally {
      setOkxMoreLoading(false);
    }
  }, [okxCursor]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(DEFAULT_WALLET, { initial: true, scope: "today" });
    }, 0);
    return () => {
      clearTimeout(timer);
      loadAbortRef.current?.abort();
    };
  }, [load]);

  function selectWallet(key) {
    const walletOption = WALLET_OPTIONS.find(option => option.key === key) || DEFAULT_WALLET_OPTION;
    setSelectedWalletKey(walletOption.key);
    void load(walletOption.address, { scope: "today" });
  }

  function loadFullHistory() {
    void load(selectedWallet.address, { scope: "history" });
  }

  const markets  = useMemo(() => groupByMarket(allTrades, closedPositions), [allTrades, closedPositions]);
  const okxPnlSummary = useMemo(
    () => summarizeOkxPnl(okxOpenPositions, okxClosedPositions),
    [okxOpenPositions, okxClosedPositions],
  );
  const filtered = useMemo(() => markets.filter(m => {
    if (filter === "win"  && m.pnl <= 0) return false;
    if (filter === "loss" && m.pnl >= 0) return false;
    if (!RESULT_FILTERS.includes(filter) && m.crypto.key !== filter) return false;
    // Filtro ventana temporal (tiene prioridad sobre el rango de fechas)
    if (timeFilter !== "all") {
      const opt = TIME_OPTIONS_BY_KEY.get(timeFilter);
      if (opt && m.lastTs < timeAnchorSecs - opt.secs) return false;
    } else if (filterDateFrom || filterDateTo) {
      const marketDate = getMarketDateKey(m.lastTs);
      if (filterDateFrom && marketDate < filterDateFrom) return false;
      if (filterDateTo && marketDate > filterDateTo) return false;
    }
    return true;
  }), [markets, filter, timeFilter, timeAnchorSecs, filterDateFrom, filterDateTo]);

  const {
    coins,
    totalPnl,
    totalGrossPnl,
    totalFees,
    totalCost,
    totalPct,
    globalFeeImpact,
    winners,
    losers,
    winrate,
    avgWin,
    avgLoss,
    profitFactor,
    maxWin,
    maxLoss,
    streakType,
    streakLabel,
    walletBalance,
  } = useMemo(() => getDashboardStats(filtered, allTrades), [filtered, allTrades]);

  const hasDateRange = timeFilter === "all" && Boolean(filterDateFrom || filterDateTo);
  const isTodayRange = filterDateFrom === defaultDate && filterDateTo === defaultDate;
  const dateRangeLabel = isTodayRange
    ? "Hoy"
    : filterDateFrom && filterDateTo
      ? `${filterDateFrom} a ${filterDateTo}`
      : filterDateFrom
        ? `Desde ${filterDateFrom}`
        : `Hasta ${filterDateTo}`;

  return (
    <div className="app">
      {/* ── Header ── */}
      <header className="header">
        <div className="header-top" style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <span className="dot" />
            <span className="header-label">Trade Tracker</span>
          </div>
        </div>
        <div className="search-row" style={{ marginBottom: 8 }}>
          <label htmlFor="exchange-select" style={{ color: "#94a3b8", fontSize: 12 }}>Tracker</label>
          <select id="exchange-select" className="wallet-select" value={selectedExchange}
            onChange={e => {
              const exchange = e.target.value;
              setSelectedExchange(exchange);
              if (exchange === "okx") void loadOkxBots();
            }}>
            <option value="polymarket">Polymarket</option>
            <option value="okx">OKX</option>
          </select>
        </div>
        {selectedExchange === "polymarket" && <div className="search-row">
          <select
            className="wallet-select"
            value={selectedWalletKey}
            onChange={e => selectWallet(e.target.value)}
            disabled={loading}
            title={selectedWallet.address}
          >
            {WALLET_OPTIONS.map(option => (
              <option key={option.key} value={option.key}>
                {option.label} - {shortWallet(option.address)}
              </option>
            ))}
          </select>
          <span className="wallet-address" title={selectedWallet.address}>
            {selectedWallet.address}
          </span>
          <button
            onClick={loadFullHistory}
            disabled={loading || dataScope === "history"}
            title="Cargar todos los trades historicos de esta wallet"
            style={{
              background: dataScope === "history" ? "#0f172a" : "#2563eb22",
              border: `1px solid ${dataScope === "history" ? "#1e2535" : "#2563eb88"}`,
              borderRadius: 6,
              color: dataScope === "history" ? "#64748b" : "#93c5fd",
              cursor: loading || dataScope === "history" ? "default" : "pointer",
              fontSize: 12,
              fontWeight: 700,
              padding: "6px 10px",
              whiteSpace: "nowrap",
            }}
          >
            {dataScope === "history" ? "Historico cargado" : "Generar historico"}
          </button>
        </div>}
      </header>

      {selectedExchange === "okx" && okxLoading && <div className="state">Cargando órdenes y posiciones de OKX…</div>}
      {selectedExchange === "okx" && okxError && <div className="state error">{okxError}</div>}
      {selectedExchange === "okx" && !okxLoading && !okxError && (
        <main className="main">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
            <div>
              <h2>Actividad de trading OKX</h2>
              <div style={{ color: "#64748b", fontSize: 12, marginTop: 5 }}>Historial de 3 meses · importes en formato español · equivalentes € con cambio ECB/OKX {okxEurRates?.date ? `(${okxEurRates.date})` : ""}</div>
            </div>
            <button className="pill" onClick={() => void loadOkxBots()}>Actualizar</button>
          </div>

          <div className="cards">
            {okxPnlSummary.length === 0 ? (
              <div className="card"><span className="card-label">P&L OKX</span><strong className="card-val">Sin posiciones con P&L</strong></div>
            ) : okxPnlSummary.map(summary => (
              <div className="card" key={summary.currency}>
                <span className="card-label">P&L total · {summary.currency}</span>
                <strong className="card-val" style={{ color: summary.total >= 0 ? "#4ade80" : "#f87171" }}>
                  {summary.total > 0 ? "+" : ""}{formatOkxAmount(summary.total)} {summary.currency}
                </strong>
                <span style={{ color: "#cbd5e1", fontSize: 12 }}>
                  {formatEurEquivalent(summary.total, summary.currency, okxEurRates) || "Conversión a € no disponible"}
                </span>
                <span style={{ color: summary.percentage == null ? "#64748b" : summary.percentage >= 0 ? "#4ade80" : "#f87171", fontSize: 13, fontWeight: 700 }}>
                  {summary.percentage == null ? "—" : `${summary.percentage > 0 ? "+" : ""}${formatOkxAmount(summary.percentage, 2)}%`}
                </span>
                <span style={{ color: "#64748b", fontSize: 11, marginTop: 4 }}>
                  Cerrado: {formatOkxAmount(summary.realized)} ({formatEurEquivalent(summary.realized, summary.currency, okxEurRates) || "—"}) · Abierto: {formatOkxAmount(summary.unrealized)} ({formatEurEquivalent(summary.unrealized, summary.currency, okxEurRates) || "—"})
                </span>
              </div>
            ))}
          </div>

          <div className="pills" role="tablist" aria-label="Datos de OKX">
            {[
              ["orders", `Historial de órdenes (${okxOrders.length})`],
              ["open", `Posiciones abiertas (${okxOpenPositions.length})`],
              ["closed", `Posiciones cerradas (${okxClosedPositions.length})`],
              ["bots", `Bots grid (${okxBots.length})`],
            ].map(([view, label]) => (
              <button key={view} className={`pill ${okxView === view ? "pill-active" : ""}`} onClick={() => setOkxView(view)} role="tab" aria-selected={okxView === view}>{label}</button>
            ))}
          </div>

          {okxView === "orders" && (okxOrders.length === 0 ? <div className="state">No hay órdenes ejecutadas en el historial disponible.</div> : (
            <div className="market-list">
              {okxOrders.map(order => {
                const role = getOkxOrderRole(order);
                const executionPrice = Number(order.avgPx) > 0 ? order.avgPx : order.px;
                const quoteCurrency = getOkxQuoteCurrency(order.instId);
                return <article className="market-row" key={`${order.instType}:${order.ordId}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong>{order.instId}</strong>
                      <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 5 }}>
                        {order.side === "buy" ? "Compra" : "Venta"} · {order.ordType} · {okxOrderStateLabel(order.state)} · {order.posSide && order.posSide !== "net" ? order.posSide : ""}
                      </div>
                      {role && <span style={{ display: "inline-block", marginTop: 6, borderRadius: 4, padding: "2px 7px", background: role === "Entrada" ? "#14532d44" : "#4c1d9544", border: `1px solid ${role === "Entrada" ? "#22c55e66" : "#7c3aed66"}`, color: role === "Entrada" ? "#4ade80" : "#c4b5fd", fontSize: 10, fontWeight: 700 }}>{role === "Entrada" ? "↑ " : "↓ "}{role.toUpperCase()}</span>}
                    </div>
                    <div style={{ textAlign: "right", color: "#64748b", fontSize: 12 }}>
                      {new Date(Number(order.cTime)).toLocaleString("es-ES")}
                      {order.lever ? <div>{order.lever}×</div> : null}
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, marginTop: 14, fontSize: 12 }}>
                    <div><span style={{ color: "#64748b" }}>Cantidad</span><div>{formatOkxAmount(order.sz)}</div></div>
                    <div><span style={{ color: "#64748b" }}>Completada</span><div>{formatOkxAmount(order.accFillSz || 0)}</div></div>
                    <div><span style={{ color: "#64748b", display: "block", marginBottom: 5 }}>Precio de ejecución</span><OkxPriceBadge label={role || "Ejecución"} price={executionPrice} currency={quoteCurrency} eurRates={okxEurRates} /></div>
                    <div><span style={{ color: "#64748b" }}>Comisión</span><div>{formatOkxAmount(order.fee)} {order.feeCcy || ""}</div>{formatEurEquivalent(order.fee, order.feeCcy, okxEurRates) && <div style={{ color: "#cbd5e1", fontSize: 11 }}>{formatEurEquivalent(order.fee, order.feeCcy, okxEurRates)}</div>}</div>
                  </div>
                </article>;
              })}
            </div>
          ))}

          {okxView === "open" && (
            <>
              {okxOpenPositions.length === 0 ? <div className="state">No hay posiciones abiertas.</div> : (
                <div className="market-list">
                  {okxOpenPositions.map(position => {
                    const direction = getOkxPositionDirection(position);
                    const priceMove = getOkxPriceMove(position.avgPx, position.markPx, direction);
                    const quoteCurrency = getOkxQuoteCurrency(position.instId);
                    return <article className="market-row" key={`${position.instId}:${position.posId}:${position.posSide}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                        <div><strong>{position.instId}</strong><div style={{ color: "#94a3b8", fontSize: 12, marginTop: 5 }}>{position.mgnMode} · {position.lever || "—"}×</div></div>
                        <div style={{ textAlign: "right" }}>
                          <strong style={{ color: Number(position.upl) >= 0 ? "#4ade80" : "#f87171" }}>{formatOkxAmount(position.upl)} {position.ccy}</strong>
                          <div style={{ color: "#cbd5e1", fontSize: 11 }}>{formatEurEquivalent(position.upl, position.ccy, okxEurRates) || "Conversión a € no disponible"}</div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 10 }}>
                        <OkxPriceBadge label={`Entrada ${direction === "short" ? "↓" : "↑"} ${direction.toUpperCase()}`} price={position.avgPx} currency={quoteCurrency} eurRates={okxEurRates} />
                        <OkxPriceBadge label="Mark" price={position.markPx} currency={quoteCurrency} eurRates={okxEurRates} delta={priceMove.delta} favorable={priceMove.favorable} />
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, marginTop: 14, fontSize: 12 }}>
                        <div><span style={{ color: "#64748b" }}>Tamaño</span><div>{formatOkxAmount(position.pos)}</div></div>
                        <div><span style={{ color: "#64748b" }}>P&L %</span><div>{Number.isFinite(Number(position.uplRatio)) ? `${formatOkxAmount(Number(position.uplRatio) * 100, 2)}%` : "—"}</div></div>
                      </div>
                    </article>;
                  })}
                </div>
              )}
              <h3 style={{ margin: "20px 0 10px", fontSize: 14 }}>Órdenes pendientes</h3>
              {okxPendingOrders.length === 0 ? <div className="state" style={{ padding: 20 }}>No hay órdenes pendientes.</div> : (
                <div className="market-list">{okxPendingOrders.map(order => (
                  <article className="market-row" key={`${order.instType}:${order.ordId}`}>
                    <strong>{order.instId} · {order.side === "buy" ? "Compra" : "Venta"}</strong>
                    <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 6 }}>Cantidad {formatOkxAmount(order.sz)} · Ejecutada {formatOkxAmount(order.accFillSz || 0)} · Precio {order.px ? `${formatOkxAmount(order.px, 6)} ${getOkxQuoteCurrency(order.instId)}` : "Mercado"} · {okxOrderStateLabel(order.state)}</div>
                    {order.px && <div style={{ color: "#cbd5e1", fontSize: 11, marginTop: 4 }}>{formatEurEquivalent(order.px, getOkxQuoteCurrency(order.instId), okxEurRates) || "Conversión a € no disponible"} / unidad</div>}
                  </article>
                ))}</div>
              )}
            </>
          )}

          {okxView === "closed" && (okxClosedPositions.length === 0 ? <div className="state">No hay posiciones cerradas en los últimos 3 meses.</div> : (
            <div className="market-list">
              {okxClosedPositions.map((position, index) => {
                const direction = getOkxPositionDirection(position);
                const priceMove = getOkxPriceMove(position.openAvgPx, position.closeAvgPx, direction);
                const quoteCurrency = getOkxQuoteCurrency(position.instId);
                return <article className="market-row" key={`${position.posId}:${position.cTime}:${index}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <div><strong>{position.instId}</strong><div style={{ color: "#94a3b8", fontSize: 12, marginTop: 5 }}>{position.mgnMode} · {position.lever || "—"}×</div></div>
                    <div style={{ textAlign: "right" }}><strong style={{ color: Number(position.realizedPnl) >= 0 ? "#4ade80" : "#f87171" }}>{formatOkxAmount(position.realizedPnl)} {position.ccy}</strong><div style={{ color: "#cbd5e1", fontSize: 11 }}>{formatEurEquivalent(position.realizedPnl, position.ccy, okxEurRates) || "Conversión a € no disponible"}</div></div>
                  </div>
                  <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 10 }}>
                    <OkxPriceBadge label={`Entrada ${direction === "short" ? "↓" : "↑"} ${direction.toUpperCase()}`} price={position.openAvgPx} currency={quoteCurrency} eurRates={okxEurRates} />
                    <OkxPriceBadge label="Salida ↓" price={position.closeAvgPx} currency={quoteCurrency} eurRates={okxEurRates} delta={priceMove.delta} favorable={priceMove.favorable} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, marginTop: 14, fontSize: 12 }}>
                    <div><span style={{ color: "#64748b" }}>Tamaño cerrado</span><div>{formatOkxAmount(position.closeTotalPos)}</div></div>
                    <div><span style={{ color: "#64748b" }}>Rentabilidad</span><div>{formatOkxAmount(Number(position.pnlRatio || 0) * 100, 2)}%</div></div>
                    <div><span style={{ color: "#64748b" }}>Fecha cierre</span><div>{new Date(Number(position.uTime)).toLocaleString("es-ES")}</div></div>
                  </div>
                </article>;
              })}
            </div>
          ))}

          {okxView === "bots" && (okxBots.length === 0 ? <div className="state">No se encontraron bots grid en esta cuenta.</div> : (
            <div className="market-list">{okxBots.map(bot => (
              <article className="market-row" key={`${bot.algoOrdType}:${bot.algoId}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                  <div><strong>{bot.instId}</strong><div style={{ color: "#64748b", fontSize: 12, marginTop: 5 }}>{bot.algoOrdType === "contract_grid" ? "Grid de contratos" : "Grid spot"} · {bot.state}</div></div>
                  <div style={{ textAlign: "right" }}><strong style={{ color: Number(bot.totalPnl) >= 0 ? "#4ade80" : "#f87171" }}>{formatOkxAmount(bot.totalPnl, 4)} {bot.tradeQuoteCcy || "USDT"}</strong><div style={{ color: "#cbd5e1", fontSize: 11 }}>{formatEurEquivalent(bot.totalPnl, bot.tradeQuoteCcy || "USDT", okxEurRates) || ""}</div><div style={{ color: "#64748b", fontSize: 12, marginTop: 5 }}>{Number(bot.tradeNum || bot.arbitrageNum || 0)} operaciones · {new Date(Number(bot.cTime)).toLocaleString("es-ES")}</div></div>
                </div>
                <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 10 }}>Rango: {formatOkxAmount(bot.minPx, 6)} – {formatOkxAmount(bot.maxPx, 6)} · Inversión: {formatOkxAmount(bot.investment || bot.quoteSz || bot.sz)}</div>
              </article>
            ))}</div>
          ))}

          {(okxHasMoreOrders || okxHasMoreClosedPositions) && (
            <button className="pill" style={{ marginTop: 16 }} disabled={okxMoreLoading} onClick={() => void loadMoreOkxHistory()}>
              {okxMoreLoading ? "Cargando…" : "Cargar más historial y actualizar resumen"}
            </button>
          )}
        </main>
      )}

      {selectedExchange === "polymarket" && loading && <div className="state">{loadStatus || "⟳ Cargando trades…"}</div>}
      {selectedExchange === "polymarket" && error && <div className="state error">⚠ {error}</div>}

      {selectedExchange === "polymarket" && !loading && !error && allTrades.length > 0 && (
        <main className="main">

          {/* ── Summary cards ── */}
          <div style={{ marginBottom: 20 }}>
            {/* Cabecera colapsable */}
            <div
              onClick={() => setSummaryOpen(o => !o)}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                cursor: "pointer", userSelect: "none",
                padding: "7px 12px",
                background: "#1a1f2e",
                border: "1px solid #1e2535",
                borderRadius: summaryOpen ? "10px 10px 0 0" : 10,
                transition: "border-radius .15s",
              }}>
              {/* Lado izquierdo: P&L neto destacado */}
              <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                <span style={{ fontSize:12, color:"#475569", fontWeight:600, textTransform:"uppercase", letterSpacing:".07em" }}>
                  Rendimiento
                </span>
                <span style={{ fontSize:15, fontWeight:800, color: totalPnl >= 0 ? "#4ade80" : "#f87171" }}>
                  {fmt(totalPnl)} $
                </span>
                <span style={{ fontSize:11, color: totalPct >= 0 ? "#4ade80" : "#f87171" }}>
                  ({fmtPct(totalPct)})
                </span>
                <span style={{ fontSize:11, color:"#334155" }}>·</span>
                <span style={{ fontSize:11, color: winrate >= 50 ? "#4ade80" : "#f87171" }}>
                  WR {winrate.toFixed(0)}%
                </span>
                <span style={{ fontSize:11, color:"#334155" }}>·</span>
                <span style={{ fontSize:11, color:"#334155" }}>
                  {streakLabel}
                </span>
              </div>
              {/* Lado derecho: toggle */}
              <span style={{ fontSize:10, color:"#334155", whiteSpace:"nowrap", marginLeft:8 }}>
                <span style={{ fontSize: 20, color: "#334155", lineHeight: 1, display: "flex", alignItems: "center" }}>
                  {summaryOpen ? "▲" : "▼"}
                </span>
              </span>
            </div>

            {/* Cards expandibles */}
            {summaryOpen && (
              <div className="cards" style={{ borderRadius:"0 0 10px 10px", border:"1px solid #1e2535", borderTop:"none", padding:12, marginBottom:0 }}>
                {[
                  { label:"P&L Neto",        val: fmt(totalPnl)+" $",                               col: totalPnl >= 0 ? "#4ade80":"#f87171" },
                  { label:"P&L Bruto",       val: fmt(totalGrossPnl)+" $",                          col: totalGrossPnl >= 0 ? "#4ade80":"#f87171" },
                  /*{ label:"Fees totales",    val: "-"+totalFees.toFixed(3)+" $",                    col: "#fb923c" },*/
                  { label:"Retorno",         val: fmtPct(totalPct),                                 col: totalPct >= 0 ? "#4ade80":"#f87171" },
                  { label:"Mercados",        val: markets.length,                                   col: "#94a3b8" },
                  { label:"Ganadoras",       val: `${winners}`,                                     col: "#4ade80" },
                  { label:"Perdedoras",      val: `${losers}`,                                      col: "#f87171" },
                  { label:"Winrate",         val: `${winrate.toFixed(1)}%`,                         col: winrate >= 50 ? "#4ade80":"#f87171" },
                  { label:"Profit Factor",   val: isFinite(profitFactor) ? profitFactor.toFixed(2) : "∞", col: profitFactor >= 1 ? "#4ade80":"#f87171" },
                  { label:"Avg Win / Loss",  val: `${avgWin.toFixed(2)}$ / ${avgLoss.toFixed(2)}$`, col: avgWin >= avgLoss ? "#4ade80":"#fbbf24" },
                  { label:"Mayor ganancia",  val: fmt(maxWin)+" $",                                 col: "#4ade80" },
                  { label:"Mayor pérdida",   val: fmt(maxLoss)+" $",                                col: "#f87171" },
                  { label:"Racha actual",    val: streakLabel,                                      col: streakType==="win" ? "#4ade80" : streakType==="loss" ? "#f87171":"#94a3b8" },
                  { label:"Invertido",       val: totalCost.toFixed(1)+" $",                        col: "#94a3b8" },
                  { label:"Balance wallet",  val: walletBalance.toFixed(2)+" $",                    col: "#fbbf24" },
                ].map(c => (
                  <div key={c.label} className="card">
                    <span className="card-label">{c.label}</span>
                    <span className="card-val" style={{ color:c.col }}>{c.val}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Fee alert global ── */}
          {totalFees > 0 && globalFeeImpact > 5 && (
            <div className="fee-alert">
              ⚠ Las fees consumen el <strong>{globalFeeImpact.toFixed(1)}%</strong> de tus ganancias brutas
            </div>
          )}

          {/* ── P&L por token ── */}
          {coins.length > 0 && (
            <div className="token-section">
              <div className="section-title" style={{ display:"flex", alignItems:"center", justifyContent:"space-between", cursor:"pointer", userSelect:"none" }}
                onClick={() => setTokensOpen(o => !o)}>
                <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span>P&amp;L por token</span>
                  <span style={{ fontSize: 20, color: "#334155", lineHeight: 1, display: "flex", alignItems: "center" }}>
                    {tokensOpen ? "▲" : "▼"}
                  </span>
                </span>
              </div>
              {tokensOpen && (
                <div className="token-grid">
                {coins.map(c => {
                    const { sym, col } = getCrypto(c.key);
                    const wr       = c.total > 0 ? (c.wins / c.total) * 100 : 0;
                    const pnlColor = c.pnl >= 0 ? "#4ade80" : "#f87171";
                    const wrColor  = wr    >= 50 ? "#4ade80" : "#f87171";
                    const wrLabel  = `${wr.toFixed(0)}% (${c.wins}/${c.total})`;
                    return (
                      <div key={c.key} className="token-card" style={{ borderColor: col.border, background: col.bg }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                          <span style={{ color: col.text, fontSize: 20 }}>{sym}</span>
                          <span style={{ color: col.text, fontWeight: 700, textTransform: "uppercase", fontSize: 13 }}>{c.key}</span>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                            <span style={{ color: "#64748b" }}>P&amp;L Neto</span>
                            <span style={{ color: pnlColor, fontWeight: 700 }}>{fmt(c.pnl)} $</span>
                          </div>
                          {c.fees > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                              <span style={{ color: "#64748b" }}>Fees</span>
                              <span style={{ color: "#fb923c" }}>-{fmtNum(c.fees, 3)} $</span>
                            </div>
                          )}
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                            <span style={{ color: "#64748b" }}>Winrate</span>
                            <span style={{ color: wrColor }}>{wrLabel}</span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                            <span style={{ color: "#64748b" }}>Invertido</span>
                            <span style={{ color: "#94a3b8" }}>{fmtNum(c.cost, 2)} $</span>
                          </div>
                        </div>
                        {c.markets.length > 0 && (
                          <div className="token-market-list">
                            {c.markets.map(market => {
                              const marketWr = market.total > 0 ? (market.wins / market.total) * 100 : 0;
                              return (
                                <div key={market.key} className="token-market-row">
                                  <span className="token-market-label">{market.label}</span>
                                  <span className="token-market-meta">
                                    {market.total} mercado{market.total !== 1 ? "s" : ""} - WR {marketWr.toFixed(0)}%
                                  </span>
                                  <span
                                    className="token-market-pnl"
                                    style={{ color: market.pnl >= 0 ? "#4ade80" : "#f87171" }}
                                  >
                                    {fmt(market.pnl)} $
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── Filter pills ── */}
          <div className="pills">
            {RESULT_FILTERS.map(f => (
              <button key={f} className={`pill ${filter===f?"pill-active":""}`} onClick={() => setFilter(f)}>
                {f==="all"?"Todos":f==="win"?"✓ Ganadoras":"✗ Perdedoras"}
              </button>
            ))}
            {coins.map(c => {
              const { sym, col } = getCrypto(c.key);
              const active = filter === c.key;
              return (
                <button key={c.key} className="pill pill-coin"
                  style={{ background:active?col.border+"44":"", borderColor:active?col.border:"", color:active?col.text:"" }}
                  onClick={() => setFilter(active?"all":c.key)}>
                  <span style={{ color:col.text }}>{sym}</span>
                  <span style={{ textTransform:"uppercase" }}>{c.key}</span>
                  <span style={{ color:c.pnl>=0?"#4ade80":"#f87171" }}>{fmt(c.pnl)}$</span>
                </button>
              );
            })}
          </div>

          {/* ── Time filter pills ── */}
          <div style={{ display:"flex", flexWrap:"wrap", gap:6, margin:"0 0 14px 0", alignItems:"center" }}>
            <span style={{ fontSize:11, color:"#475569", textTransform:"uppercase", letterSpacing:".06em", marginRight:4 }}>🕐</span>
            {TIME_FILTER_OPTIONS.map(o => {
              const active = timeFilter === o.key;
              return (
                <button key={o.key}
                  onClick={() => selectTimeFilter(o.key)}
                  style={{
                    background:  active ? "#3b82f622" : "#1a1f2e",
                    border:      `1px solid ${active ? "#3b82f6" : "#1e2535"}`,
                    borderRadius: 16,
                    padding:     "3px 11px",
                    color:       active ? "#60a5fa" : "#64748b",
                    fontSize:    11,
                    fontWeight:  active ? 700 : 500,
                    cursor:      "pointer",
                    transition:  "all .15s",
                  }}>
                  {o.label}
                </button>
              );
            })}
          </div>

          {/* ── Date filter ── */}
          <div style={{ margin:"0 0 8px 0", display:"flex", alignItems:"center", flexWrap:"wrap", gap:8 }}>
            <span style={{ fontSize:12, color:"#64748b" }}>Fecha:</span>
            <label htmlFor="filter-date-from" style={{ fontSize:11, color:"#475569" }}>Desde</label>
            <input id="filter-date-from" type="date" value={filterDateFrom}
              onChange={e => selectDateFrom(e.target.value)}
              style={{ fontSize:12, padding:"2px 8px", background:"#1a1f2e", border:"1px solid #1e2535", borderRadius:6, color:"#e2e8f0" }}
              max={filterDateTo || defaultDate} />
            <label htmlFor="filter-date-to" style={{ fontSize:11, color:"#475569" }}>Hasta</label>
            <input id="filter-date-to" type="date" value={filterDateTo}
              onChange={e => selectDateTo(e.target.value)}
              style={{ fontSize:12, padding:"2px 8px", background:"#1a1f2e", border:"1px solid #1e2535", borderRadius:6, color:"#e2e8f0" }}
              min={filterDateFrom || undefined}
              max={defaultDate} />
            {(filterDateFrom || filterDateTo) && (
              <button onClick={clearDateRange}
                title="Quitar rango de fechas"
                style={{ fontSize:12, background:"none", border:"none", color:"#64748b", cursor:"pointer" }}>x</button>
            )}
          </div>

          {/* Active filter badges */}
          {(filter !== "all" || timeFilter !== "all" || hasDateRange) && (
            <div style={{ margin:"6px 0 14px 0", display:"flex", gap:8, flexWrap:"wrap" }}>
              {filter !== "all" && (
                <span style={{ background:"#1e2535", color:"#60a5fa", borderRadius:4, padding:"2px 8px", fontSize:11 }}>
                  Filtro: {filter}
                </span>
              )}
              {timeFilter !== "all" && (
                <span style={{ background:"#1e253599", color:"#38bdf8", borderRadius:4, padding:"2px 8px", fontSize:11, border:"1px solid #0ea5e944" }}>
                  🕐 Últimas {TIME_OPTIONS_BY_KEY.get(timeFilter)?.label}
                </span>
              )}
              {hasDateRange && (
                <span style={{ background:"#1e2535", color:"#fbbf24", borderRadius:4, padding:"2px 8px", fontSize:11 }}>
                  Fecha: {dateRangeLabel}
                </span>
              )}
              <span style={{ color:"#334155", fontSize:11, alignSelf:"center" }}>
                → {filtered.length} mercado{filtered.length!==1?"s":""}
              </span>
            </div>
          )}

          {/* ── Market list ── */}
          <div className="market-list">
            {filtered.map(m => {
              const { sym, col } = m.crypto;
              const win     = m.pnl >= 0;
              const firstBuy = m.firstBuy;
              const isOpen  = expanded[m.conditionId];
              const hasManual = m.hasManual;

              return (
                <div key={m.conditionId} className="market-row"
                  onMouseEnter={e => e.currentTarget.style.borderColor = col.border}
                  onMouseLeave={e => e.currentTarget.style.borderColor = "#1e2535"}>

                  {/* ── Fila principal (clickable) ── */}
                  <div style={{ display:"flex", alignItems:"center", gap:14, width:"100%", cursor:"pointer" }}
                    onClick={() => toggleExpand(m.conditionId)}>

                    <div className="coin-icon" style={{ background:col.bg, borderColor:col.border, color:col.text }}>
                      {m.icon
                        ? <img src={m.icon} alt="icono" style={{ width:22, height:22, objectFit:"contain" }} />
                        : sym}
                    </div>

                    <div className="market-info">
                      <div className="market-title" style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                        <span>{m.title}</span>
                        <button
                          title="Copiar título"
                          onClick={e => copyTitle(e, m.conditionId, m.title)}
                          style={{
                            background: "none", border: "none", cursor: "pointer",
                            padding: "2px 5px", borderRadius: 4,
                            color: copiedId === m.conditionId ? "#4ade80" : "#475569",
                            fontSize: 16, lineHeight: 1, flexShrink: 0,
                            transition: "color .2s",
                          }}>
                          {copiedId === m.conditionId ? "✓" : "⧉"}
                        </button>
                        {m.slug && (
                          <a
                            href={`https://polymarket.com/es/event/${m.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir mercado en Polymarket"
                            onClick={e => e.stopPropagation()}
                            style={{
                              color: "#475569",
                              fontSize: 16,
                              lineHeight: 1,
                              display: "inline-flex",
                              alignItems: "center",
                              padding: "2px 5px",
                            }}
                            className="market-link-icon"
                          >
                            ↗
                          </a>
                        )}
                        {hasManual && (
                          <span style={{
                            fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "1px 6px",
                            background: "#7c3aed33", color: "#a78bfa",
                            border: "1px solid #7c3aed66",
                          }}>✏ manual</span>
                        )}
                        {hasManual && (
                          <span style={{
                            fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "1px 6px",
                            background: "#0f172a", color: "#a78bfa",
                            border: "1px solid #7c3aed44",
                          }}>{m.manualWalletLabel || selectedWallet.label}</span>
                        )}
                        <span style={{
                          fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "1px 6px",
                          background: "#0f172a", color: "#38bdf8",
                          border: "1px solid #0ea5e944",
                        }}>{m.marketTimeframe.label}</span>
                        {m.hasSettlement && (
                          <span
                            title="P&L realizado desde Polymarket closed-positions"
                            style={{
                              fontSize: 10, fontWeight: 700, borderRadius: 4, padding: "1px 6px",
                              background: "#064e3b44", color: "#34d399",
                              border: "1px solid #10b98155",
                            }}>
                            oficial{m.settlement?.winningOutcomes?.length ? `: ${[...new Set(m.settlement.winningOutcomes)].join("/")}` : ""}
                          </span>
                        )}
                        {firstBuy?.outcome && (() => {
                          const isUp     = firstBuy.outcome.toLowerCase() === "up";
                          const entryC   = m.avgEntryPrice > 0 ? Math.round(m.avgEntryPrice * 100) : null;
                          const exitC    = m.avgExitPrice  > 0 ? Math.round(m.avgExitPrice  * 100) : null;
                          const dirLabel = isUp ? "↑ UP" : "↓ DOWN";
                          const bg       = isUp ? "#14532d88" : "#7f1d1d88";
                          const col      = isUp ? "#4ade80"   : "#f87171";
                          const border   = isUp ? "#22c55e66" : "#ef444466";
                          return (
                            <>
                              {/* Badge dirección + precio entrada */}
                              <span style={{
                                fontSize:12, fontWeight:700, borderRadius:4, padding:"1px 8px",
                                background: bg, color: col,
                                border:"1px solid", borderColor: border,
                                letterSpacing:1, display:"flex", alignItems:"center", gap:5,
                              }}>
                                {dirLabel}
                                {entryC !== null && (
                                  <span style={{ fontWeight:800, fontSize:13 }}>
                                    {entryC}¢
                                  </span>
                                )}
                              </span>
                              {/* Badge salida si existe */}
                              {exitC !== null && (
                                <span style={{
                                  fontSize:12, fontWeight:700, borderRadius:4, padding:"1px 8px",
                                  background:"#1e2535", color:"#a78bfa",
                                  border:"1px solid", borderColor:"#7c3aed44",
                                  letterSpacing:1, display:"flex", alignItems:"center", gap:5,
                                }}>
                                  <span style={{ color:"#64748b", fontWeight:400 }}></span>
                                  <span style={{ fontWeight:800, fontSize:13 }}>{exitC}¢</span>
                                  {entryC !== null && exitC !== entryC && (
                                    <span style={{
                                      color: exitC > entryC ? "#4ade80" : "#f87171",
                                      fontSize:11,
                                    }}>
                                      {exitC > entryC ? `+${exitC - entryC}` : `${exitC - entryC}`}¢
                                    </span>
                                  )}
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      <div style={{ display:"flex", gap:8, marginTop:4, flexWrap:"wrap", alignItems:"center" }}>
                        <span style={{ fontSize:11, color:"#64748b" }}>{fmtDate(m.lastTs)}</span>
                        <span style={{ fontSize:11, color:"#334155" }}>·</span>
                        <span style={{ fontSize:11, color:"#64748b" }}>
                          {m.trades.length} trades &nbsp;
                          <span style={{ color:"#4ade8099" }}>{m.numBuys}B</span>
                          {" / "}
                          <span style={{ color:"#f8717199" }}>{m.numSells}S</span>
                        </span>
                        <span style={{ fontSize:11, color:"#334155" }}>·</span>
                        <span style={{ fontSize:11, color:"#64748b" }}>Invertido: {m.buyCost.toFixed(2)}$</span>
                        {m.duration > 0 && <>
                          <span style={{ fontSize:11, color:"#334155" }}>·</span>
                          <span style={{ fontSize:11, color:"#64748b" }}>⏱ {fmtDuration(m.duration)}</span>
                        </>}
                      </div>
                    </div>

                    {/* P&L column */}
                    <div className="market-pnl" style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:3, minWidth:160 }}>
                      {m.totalFees > 0 && (
                        <div style={{ display:"flex", gap:10, fontSize:11 }}>
                          <span style={{ color:"#475569" }}>Bruto:&nbsp;<span style={{ color:"#94a3b8" }}>{fmt(m.grossPnl)}$</span></span>
                          <span style={{ color:"#475569" }}>Fees:&nbsp;<span style={{ color:"#fb923c" }}>-{m.totalFees.toFixed(3)}$</span></span>
                        </div>
                      )}
                      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <span className="pnl-val" style={{ color:win?"#4ade80":"#f87171" }}>{fmt(m.pnl)} $</span>
                        <span className="pnl-badge" style={{
                          background:  win?"#14532d44":"#7f1d1d44",
                          borderColor: win?"#22c55e44":"#ef444444",
                          color:       win?"#4ade80":"#f87171",
                          fontSize:13, fontWeight:600,
                        }}>{fmtPct(m.pct)}</span>
                      </div>
                      {m.totalFees > 0 && m.feeImpact > 10 && (
                        <span style={{
                          fontSize:11, fontWeight:700, borderRadius:4, padding:"1px 6px",
                          background:  m.feeImpact > 30 ? "#7c2d1244":"#1e2535",
                          color:       m.feeImpact > 30 ? "#fb923c":"#94a3b8",
                          border:"1px solid",
                          borderColor: m.feeImpact > 30 ? "#fb923c66":"transparent",
                          whiteSpace:"nowrap",
                        }}>
                          ⚠ Fees consuming {m.feeImpact.toFixed(0)}% of profits
                        </span>
                      )}
                      <span style={{ fontSize:10, color:"#334155", marginTop:2 }}>{isOpen?"▲ cerrar":"▼ detalle"}</span>
                    </div>
                  </div>

                  {/* ── Panel expandido ── */}
                  {isOpen && (
                    <div style={{
                      marginTop:14, paddingTop:14,
                      borderTop:"1px solid #1e2535",
                      width:"100%",
                    }}>
                      {/* Métricas en grid */}
                      <div style={{
                        display:"grid",
                        gridTemplateColumns:"repeat(auto-fit, minmax(155px, 1fr))",
                        gap:8, marginBottom:12,
                      }}>
                        {[
                          { label:"P&L Bruto",            val:fmt(m.grossPnl)+" $",                      col:m.grossPnl>=0?"#4ade80":"#f87171" },
                          { label:"P&L Neto",              val:fmt(m.pnl)+" $",                           col:m.pnl>=0?"#4ade80":"#f87171" },
                          { label:"Compras",               val:`${m.numBuys} (${m.buyCost.toFixed(2)}$)`, col:"#94a3b8" },
                          { label:"Ventas",                val:`${m.numSells} (${m.sellRevenue.toFixed(2)}$)`, col:"#94a3b8" },
                          { label:"Precio medio entrada",  val:m.avgEntryPrice>0 ? m.avgEntryPrice.toFixed(4)+" $":"-", col:"#60a5fa" },
                          { label:"Precio medio salida",   val:m.avgExitPrice>0  ? m.avgExitPrice.toFixed(4)+" $":"-",  col:"#a78bfa" },
                          { label:"Tamaño medio trade",    val:m.avgTradeSize>0  ? m.avgTradeSize.toFixed(2):"0",        col:"#94a3b8" },
                          { label:"Primer trade",          val:m.firstTs<Infinity ? fmtDate(m.firstTs):"-",              col:"#64748b" },
                          { label:"Último trade",          val:fmtDate(m.lastTs),                                        col:"#64748b" },
                          { label:"Duración",              val:fmtDuration(m.duration),                                  col:"#fbbf24" },
                        ].map(d => (
                          <div key={d.label} style={{
                            background:"#0d0f14", borderRadius:6, padding:"8px 10px",
                            border:"1px solid #1e2535",
                          }}>
                            <div style={{ fontSize:10, color:"#475569", textTransform:"uppercase", letterSpacing:"0.05em", marginBottom:3 }}>{d.label}</div>
                            <div style={{ fontSize:13, fontWeight:700, color:d.col }}>{d.val}</div>
                          </div>
                        ))}
                      </div>

                      {/* Log de trades individuales */}
                      <div style={{ background:"#0d0f14", borderRadius:6, padding:"10px 12px", border:"1px solid #1e2535" }}>
                        <div style={{ fontSize:10, color:"#475569", textTransform:"uppercase", letterSpacing:"0.05em", marginBottom:8 }}>
                          Trades individuales
                        </div>
                        <div style={{ display:"flex", flexDirection:"column", gap:2 }}>
                          {m.sortedTrades.map((t, i) => (
                            <div key={i} style={{
                              display:"flex", gap:12, alignItems:"center",
                              fontSize:11, padding:"4px 0",
                              borderBottom: i < m.trades.length-1 ? "1px solid #1e253560":"none",
                            }}>
                              <span style={{ color:t.side==="BUY"?"#4ade80":"#f87171", fontWeight:700, minWidth:32 }}>
                                {t.side}
                              </span>
                              <span style={{ color:"#94a3b8", minWidth:52, fontVariantNumeric:"tabular-nums" }}>
                                {t.price?.toFixed(4)} $
                              </span>
                              <span style={{ color:"#64748b", minWidth:62 }}>
                                ×{t.size?.toFixed(2)}
                              </span>
                              <span style={{ color:"#475569" }}>{fmtDate(t.timestamp)}</span>
                              {t.feeRateBps > 0 && (
                                <span style={{ color:"#fb923c", marginLeft:"auto" }}>
                                  fee {(t.feeRateBps/100).toFixed(2)}%
                                </span>
                              )}
                              {t._manual && (
                                <span style={{
                                  marginLeft: "auto", fontSize: 10, fontWeight: 700,
                                  background: "#7c3aed33", color: "#a78bfa",
                                  border: "1px solid #7c3aed66", borderRadius: 4,
                                  padding: "1px 5px",
                                }}>{t._manualWalletLabel || selectedWallet.label} manual</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {filtered.length === 0 && <div className="state">Sin mercados para este filtro</div>}
          </div>
        </main>
      )}

      {selectedExchange === "polymarket" && !loading && !error && allTrades.length === 0 && (
        <div className="state">
          {dataScope === "today" ? "No hay trades de hoy para esta wallet" : "No hay trades para esta wallet"}
        </div>
      )}
    </div>
  );
}
