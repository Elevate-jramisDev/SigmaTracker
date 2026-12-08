import { createHmac } from "node:crypto";

const GRID_TYPES = ["grid", "contract_grid"];
const INSTRUMENT_TYPES = ["SPOT", "MARGIN", "SWAP", "FUTURES", "OPTION", "EVENTS"];
const OKX_PAGE_LIMIT = 100;

function getBaseUrl() {
  // OKX issues region-specific API keys. EEA accounts must use eea.okx.com;
  // global remains available for accounts created on the global platform.
  const region = (process.env.OKX_REGION || "eea").trim().toLowerCase();
  const domains = { eea: "eea.okx.com", global: "www.okx.com", us: "us.okx.com", tr: "tr.okx.com" };
  if (!domains[region]) throw new Error("OKX_REGION debe ser eea, global, us o tr.");
  return `https://${domains[region]}`;
}

function getCredentials() {
  const OKX_API_KEY = process.env.OKX_API_KEY?.trim();
  const OKX_SECRET_KEY = process.env.OKX_SECRET_KEY?.trim();
  const OKX_PASSPHRASE = process.env.OKX_PASSPHRASE?.trim();
  if (!OKX_API_KEY || !OKX_SECRET_KEY || !OKX_PASSPHRASE) {
    throw new Error("Faltan OKX_API_KEY, OKX_SECRET_KEY o OKX_PASSPHRASE en el entorno del servidor.");
  }
  return { apiKey: OKX_API_KEY, secretKey: OKX_SECRET_KEY, passphrase: OKX_PASSPHRASE };
}

async function privateGet(path, query, credentials) {
  const queryString = new URLSearchParams(query).toString();
  const requestPath = queryString ? `${path}?${queryString}` : path;
  const timestamp = new Date().toISOString();
  const signature = createHmac("sha256", credentials.secretKey)
    .update(`${timestamp}GET${requestPath}`)
    .digest("base64");
  const headers = {
    "OK-ACCESS-KEY": credentials.apiKey,
    "OK-ACCESS-SIGN": signature,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": credentials.passphrase,
    accept: "application/json",
  };
  if (process.env.OKX_ENV?.toLowerCase() === "demo") headers["x-simulated-trading"] = "1";
  const response = await fetch(`${getBaseUrl()}${requestPath}`, { headers });
  const payload = await response.json();
  if (!response.ok || payload.code !== "0") {
    const regionHint = payload.code === "50119"
      ? "Comprueba OKX_REGION: las cuentas del EEE usan eea; las globales, global."
      : "Verifica que la clave de API siga activa y corresponda al entorno configurado.";
    const error = new Error(`${payload.msg || `OKX respondió HTTP ${response.status}`}${payload.code ? ` (código ${payload.code})` : ""}. ${regionHint}`);
    error.status = response.status;
    throw error;
  }
  return payload.data || [];
}

export async function getOkxBots() {
  const credentials = getCredentials();
  const results = await Promise.all(GRID_TYPES.flatMap(algoOrdType => [
    privateGet("/api/v5/tradingBot/grid/orders-algo-pending", { algoOrdType, limit: "100" }, credentials),
    privateGet("/api/v5/tradingBot/grid/orders-algo-history", { algoOrdType, limit: "100" }, credentials),
  ]));
  const bots = new Map();
  results.flat().forEach(bot => bots.set(`${bot.algoOrdType}:${bot.algoId}`, bot));
  return Array.from(bots.values()).sort((a, b) => Number(b.cTime) - Number(a.cTime));
}

function parseCursor(req) {
  try {
    const params = new URL(req.url, "http://localhost").searchParams;
    return JSON.parse(params.get("cursor") || "{}");
  } catch {
    return {};
  }
}

export async function getOkxTrackerData(cursor = {}) {
  const credentials = getCredentials();
  const isHistoryPage = Boolean(Object.keys(cursor.orders || {}).length || cursor.closedPositions);
  const orderPages = await Promise.all(INSTRUMENT_TYPES.map(async instType => {
    if (cursor.orders?.[instType] === "done") return { instType, data: [] };
    const query = { instType, limit: String(OKX_PAGE_LIMIT) };
    if (cursor.orders?.[instType]) query.after = cursor.orders[instType];
    const data = await privateGet("/api/v5/trade/orders-history-archive", query, credentials);
    return { instType, data };
  }));

  const closedQuery = { limit: String(OKX_PAGE_LIMIT) };
  if (cursor.closedPositions && cursor.closedPositions !== "done") closedQuery.after = cursor.closedPositions;
  const [pendingOrders, openPositions, closedPositions, bots] = await Promise.all([
    isHistoryPage ? Promise.resolve([]) : Promise.all(INSTRUMENT_TYPES.map(instType =>
      privateGet("/api/v5/trade/orders-pending", { instType, limit: String(OKX_PAGE_LIMIT) }, credentials),
    )).then(pages => pages.flat()),
    isHistoryPage ? Promise.resolve([]) : privateGet("/api/v5/account/positions", {}, credentials),
    cursor.closedPositions === "done" ? Promise.resolve([]) : privateGet("/api/v5/account/positions-history", closedQuery, credentials),
    isHistoryPage ? Promise.resolve([]) : getOkxBots(),
  ]);

  const orders = orderPages.flatMap(({ data }) => data);
  const nextOrderCursors = {};
  for (const { instType, data } of orderPages) {
    nextOrderCursors[instType] = data.length === OKX_PAGE_LIMIT ? data[data.length - 1].ordId : "done";
  }
  const nextClosedCursor = cursor.closedPositions === "done" ? "done" : closedPositions.length >= OKX_PAGE_LIMIT
    ? closedPositions[closedPositions.length - 1].uTime
    : "done";

  return {
    orders: orders.sort((a, b) => Number(b.cTime) - Number(a.cTime)),
    pendingOrders,
    openPositions: openPositions.filter(position => Number(position.pos) !== 0),
    closedPositions,
    bots,
    cursor: {
      orders: nextOrderCursors,
      closedPositions: nextClosedCursor,
    },
    hasMoreOrders: Object.values(nextOrderCursors).some(value => value !== "done"),
    hasMoreClosedPositions: nextClosedCursor !== "done",
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Método no permitido" });
  try {
    const cursor = parseCursor(req);
    const data = await getOkxTrackerData(cursor);
    return res.status(200).json(data);
  } catch (error) {
    const status = error.status === 401 || error.status === 403 ? error.status : 502;
    return res.status(status).json({ error: error.message || "No se pudieron cargar los bots de OKX." });
  }
}
