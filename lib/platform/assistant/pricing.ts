/**
 * Public list prices in USD per 1M tokens, read from each vendor's own page in
 * November 2026. The gateway does not report a price, so this table is the only
 * source the picker has; a model that is missing here keeps its price column
 * empty instead of showing a made-up number.
 *
 * Keys are the model id without the gateway's provider prefix.
 */
export type ModelPrice = { input: number; output: number };

const MODEL_PRICES: Record<string, ModelPrice> = {
  // DeepSeek list rate (peak); V4.1 Flash is half price off-peak.
  "deepseek-v4.1-flash": { input: 0.3, output: 1.2 },
  // Z.ai / Zhipu list price.
  "glm-5.3-flash": { input: 0.15, output: 0.5 },
  // Xiaomi MiMo overseas list price.
  "mimo-v2.6-flash": { input: 0.14, output: 0.28 },
  // Tencent TokenHub list price; the launch discount ended on 2026-11-30.
  "hy4-flash": { input: 0.07, output: 0.281 },
};

/**
 * The gateway appends a checkpoint or a tuning suffix to the same published
 * model. Those variants keep the vendor's list price, so they resolve to the
 * base id. Suffixes that change the commercial offer — `free`, `fast`,
 * `economy`, `sg` — are deliberately not stripped: their price is unknown, not
 * the list price.
 */
const PRICE_SUFFIXES = ["-1017-uncen", "-1017", "-uncensored", "-abliterated", "-uncen"];

function baseName(name: string): string {
  const lower = name.toLowerCase();
  const suffix = PRICE_SUFFIXES.find((candidate) => lower.endsWith(candidate));
  const withoutSuffix = suffix ? lower.slice(0, -suffix.length) : lower;

  // The same V4.1 id is spelled `v4p1` or `v4-1` by some upstreams.
  return withoutSuffix
    .replace(/^deepseek-v4p1-/, "deepseek-v4.1-")
    .replace(/^deepseek-v4-1-/, "deepseek-v4.1-");
}

export function priceOf(model: string): ModelPrice | null {
  const name = model.slice(model.lastIndexOf("/") + 1);
  return MODEL_PRICES[baseName(name)] ?? null;
}
