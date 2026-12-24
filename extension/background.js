const QUOTE_URL = "https://qt.gtimg.cn/q=";
const MINUTE_URL = "https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=";

function toSymbol(code) {
  if (!/^\d{6}$/.test(code)) return null;
  if (/^[569]/.test(code)) return "sh" + code;
  if (/^[0123]/.test(code)) return "sz" + code;
  if (/^[48]/.test(code)) return "bj" + code;
  return null;
}

function parseQuotes(text) {
  const quotes = {};
  for (const line of text.split(";")) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes("=")) continue;
    const body = trimmed.split("=").slice(1).join("=").trim().replace(/^"/, "").replace(/"$/, "");
    const parts = body.split("~");
    if (parts.length < 33) continue;
    const code = parts[2];
    const change = Number(parts[31]);
    const pct = Number(parts[32]);
    quotes[code] = {
      name: parts[1],
      code,
      price: parts[3],
      change,
      pct,
      time: parts[30] || ""
    };
  }
  return quotes;
}

async function fetchQuotes(symbols) {
  const res = await fetch(QUOTE_URL + symbols.join(","), { cache: "no-store" });
  if (!res.ok) throw new Error("quote http " + res.status);
  const buf = await res.arrayBuffer();
  const text = new TextDecoder("gbk").decode(buf);
  return parseQuotes(text);
}

async function fetchMinute(symbol) {
  const res = await fetch(MINUTE_URL + symbol, { cache: "no-store" });
  if (!res.ok) throw new Error("minute http " + res.status);
  const data = await res.json();
  const rows = data?.data?.[symbol]?.data?.data;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => Number(String(row).split(" ")[1]))
    .filter((n) => Number.isFinite(n));
}

async function getMarketData(codes) {
  const symbols = codes.map(toSymbol).filter(Boolean);
  const quotes = symbols.length ? await fetchQuotes(symbols) : {};
  const minutes = {};
  await Promise.all(
    symbols.map(async (symbol) => {
      try {
        minutes[symbol.slice(2)] = await fetchMinute(symbol);
      } catch (err) {
        minutes[symbol.slice(2)] = [];
      }
    })
  );
  return { quotes, minutes };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "getMarketData") return;
  getMarketData(msg.codes || [])
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
  return true;
});
