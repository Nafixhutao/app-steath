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

export function priceOf(model: string): ModelPrice | null {
  const name = model.slice(model.lastIndexOf("/") + 1).toLowerCase();
  return MODEL_PRICES[name] ?? null;
}
