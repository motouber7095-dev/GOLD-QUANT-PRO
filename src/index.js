
const VERSION = "GOLD-QUANT-PRO-V1";

const CONFIG = {
  pivotLeft: 2,
  pivotRight: 2,
  minimumCandles: 30,
  minimumRiskRewardTP1: 1.5,
  minimumRiskRewardTP2: 2,
  atrPeriod: 14,
  stopBufferATR: 0.15
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}

function validCandles(candles) {
  if (!Array.isArray(candles)) return false;
  if (candles.length < CONFIG.minimumCandles) return false;

  return candles.every(c =>
    Number.isFinite(Number(c.open)) &&
    Number.isFinite(Number(c.high)) &&
    Number.isFinite(Number(c.low)) &&
    Number.isFinite(Number(c.close)) &&
    Number(c.high) >= Number(c.low) &&
    Number(c.high) >= Number(c.open) &&
    Number(c.high) >= Number(c.close) &&
    Number(c.low) <= Number(c.open) &&
    Number(c.low) <= Number(c.close)
  );
}

function calculateATR(candles, period = CONFIG.atrPeriod) {
  if (candles.length < period + 1) return null;

  const ranges = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    );

    ranges.push(tr);
  }

  const recent = ranges.slice(-period);
  return recent.reduce((sum, value) => sum + value, 0) / recent.length;
}

function findPivots(candles) {
  const highs = [];
  const lows = [];

  const left = CONFIG.pivotLeft;
  const right = CONFIG.pivotRight;

  // Solo se utilizan pivotes confirmados.
  // Nunca se utilizan velas futuras respecto al último cierre.

  for (let i = left; i < candles.length - right; i++) {
    const current = candles[i];

    let isHigh = true;
    let isLow = true;

    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;

      if (candles[j].high >= current.high) isHigh = false;
      if (candles[j].low <= current.low) isLow = false;
    }

    if (isHigh) {
      highs.push({
        index: i,
        price: current.high,
        time: current.time ?? null
      });
    }

    if (isLow) {
      lows.push({
        index: i,
        price: current.low,
        time: current.time ?? null
      });
    }
  }

  return { highs, lows };
}

function classifyStructure(candles) {
  if (!validCandles(candles)) {
    return {
      valid: false,
      trend: "UNKNOWN",
      reason: "Datos insuficientes o velas inválidas."
    };
  }

  const { highs, lows } = findPivots(candles);

  if (highs.length < 2 || lows.length < 2) {
    return {
      valid: false,
      trend: "MIXED",
      reason: "No hay suficientes pivotes confirmados."
    };
  }

  const previousHigh = highs[highs.length - 2];
  const latestHigh = highs[highs.length - 1];

  const previousLow = lows[lows.length - 2];
  const latestLow = lows[lows.length - 1];

  const higherHigh = latestHigh.price > previousHigh.price;
  const higherLow = latestLow.price > previousLow.price;

  const lowerHigh = latestHigh.price < previousHigh.price;
  const lowerLow = latestLow.price < previousLow.price;

  let trend = "SIDEWAYS";

  if (higherHigh && higherLow) trend = "BULLISH";
  if (lowerHigh && lowerLow) trend = "BEARISH";

  const last = candles[candles.length - 1];

  let bos = "NONE";
  let choch = "NONE";

  if (last.close > latestHigh.price) {
    bos = "BULLISH";
    if (trend === "BEARISH") choch = "BULLISH";
  }

  if (last.close < latestLow.price) {
    bos = "BEARISH";
    if (trend === "BULLISH") choch = "BEARISH";
  }

  return {
    valid: true,
    trend,
    bos,
    choch,
    pivots: {
      previousHigh: previousHigh.price,
      latestHigh: latestHigh.price,
      previousLow: previousLow.price,
      latestLow: latestLow.price
    },
    structure: {
      higherHigh,
      higherLow,
      lowerHigh,
      lowerLow
    },
    atr: calculateATR(candles),
    lastClose: last.close
  };
}

function analyzeMarket(data) {
  const m15 = classifyStructure(data.M15);
  const m5 = classifyStructure(data.M5);
  const m1 = classifyStructure(data.M1);

  const result = {
    version: VERSION,
    instrument: "GOLD",
    mode: "SIGNALS_ONLY",
    decision: "WAIT",
    direction: "NONE",
    quality: "UNQUALIFIED",
    entry: null,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    reason: "",
    market: {
      M15: m15,
      M5: m5,
      M1: m1
    }
  };

  if (!m15.valid || !m5.valid || !m1.valid) {
    result.reason = "Esperando suficientes velas válidas para analizar.";
    return result;
  }

  if (m15.trend !== "BULLISH" && m15.trend !== "BEARISH") {
    result.reason = "M15 no presenta una tendencia suficientemente clara.";
    return result;
  }

  if (m5.trend !== m15.trend) {
    result.reason = "M5 no confirma la dirección principal de M15.";
    return result;
  }

  if (m5.bos !== m15.trend) {
    result.reason = "Esperando ruptura de estructura M5 en dirección de M15.";
    return result;
  }

  if (m1.trend !== m15.trend && m1.bos !== m15.trend) {
    result.reason = "Esperando confirmación de entrada en M1.";
    return result;
  }

  const candles = data.M1;
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const bullishTrigger =
    m15.trend === "BULLISH" &&
    last.close > last.open &&
    last.close > previous.high;

  const bearishTrigger =
    m15.trend === "BEARISH" &&
    last.close < last.open &&
    last.close < previous.low;

  if (!bullishTrigger && !bearishTrigger) {
    result.reason = "No existe confirmación de entrada suficientemente clara en M1.";
    return result;
  }

  const direction = bullishTrigger ? "BUY" : "SELL";
  const atr = m1.atr;

  if (!Number.isFinite(atr) || atr <= 0) {
    result.reason = "No se pudo calcular la volatilidad para establecer el riesgo.";
    return result;
  }

  const buffer = atr * CONFIG.stopBufferATR;

  const entry = last.close;

  const stopLoss = direction === "BUY"
    ? Math.min(m1.pivots.latestLow, last.low) - buffer
    : Math.max(m1.pivots.latestHigh, last.high) + buffer;

  const risk = Math.abs(entry - stopLoss);

  if (risk <= 0) {
    result.reason = "Distancia de Stop Loss inválida.";
    return result;
  }

  const takeProfit1 = direction === "BUY"
    ? entry + risk * CONFIG.minimumRiskRewardTP1
    : entry - risk * CONFIG.minimumRiskRewardTP1;

  const takeProfit2 = direction === "BUY"
    ? entry + risk * CONFIG.minimumRiskRewardTP2
    : entry - risk * CONFIG.minimumRiskRewardTP2;

  result.decision = "SIGNAL_CANDIDATE";
  result.direction = direction;
  result.quality = "PENDING_VALIDATION";
  result.entry = entry;
  result.stopLoss = stopLoss;
  result.takeProfit1 = takeProfit1;
  result.takeProfit2 = takeProfit2;
  result.reason = "Confluencia inicial M15, M5 y M1. Pendiente validar retroceso, spread, niveles de liquidez y feed de XM.";

  return result;
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        name: "GOLD QUANT PRO",
        version: VERSION,
        status: "ONLINE",
        mode: "SIGNALS_ONLY",
        instrument: "GOLD",
        timeframes: ["M15", "M5", "M1"],
        message: "Motor de análisis inicial preparado."
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        status: "ONLINE",
        version: VERSION,
        instrument: "GOLD",
        mode: "SIGNALS_ONLY"
      });
    }

    if (request.method === "POST" && url.pathname === "/analyze") {
      try {
        const data = await request.json();

        if (
          !data ||
          !validCandles(data.M15) ||
          !validCandles(data.M5) ||
          !validCandles(data.M1)
        ) {
          return json({
            error: "Se requieren al menos 30 velas válidas para cada temporalidad.",
            expected: {
              M15: [{ open: 0, high: 0, low: 0, close: 0 }],
              M5: [{ open: 0, high: 0, low: 0, close: 0 }],
              M1: [{ open: 0, high: 0, low: 0, close: 0 }]
            }
          }, 400);
        }

        return json(analyzeMarket(data));

      } catch (error) {
        return json({
          error: "No se pudo procesar el análisis.",
          detail: String(error.message || error)
        }, 500);
      }
    }

    return json({
      error: "Ruta no encontrada.",
      available: ["/", "/health", "/analyze"]
    }, 404);
  }
};
