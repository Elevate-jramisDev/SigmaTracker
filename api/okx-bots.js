import { createHmac } from "node:crypto";

const GRID_TYPES = ["grid", "contract_grid"];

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
  const requestPath = `${path}?${new URLSearchParams(query)}`;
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

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Método no permitido" });
  try {
    const bots = await getOkxBots();
    return res.status(200).json({ bots });
  } catch (error) {
    const status = error.status === 401 || error.status === 403 ? error.status : 502;
    return res.status(status).json({ error: error.message || "No se pudieron cargar los bots de OKX." });
  }
}
