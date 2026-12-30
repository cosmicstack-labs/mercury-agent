/**
 * How many output tokens one model call asks for (ADR-056).
 *
 * `ceiling` is the turn's request size: MAX_OUTPUT_TOKENS when set, else
 * Mercury's own default, lowered by Token Saver Mode or after a provider
 * rejected a request as too large. A provider's own setting
 * (DEEPSEEK_MAX_OUTPUT_TOKENS) is used for that provider instead of the
 * general MAX_OUTPUT_TOKENS, unless Mercury lowered the request this turn.
 * Without a setting of its own, a provider's known limit (deepseek-chat's
 * 8K) still caps the request.
 */
export interface OutputTokenProvider {
  getMaxOutputTokens(): number | undefined;
  configuredMaxOutputTokens?(): number | undefined;
}

export function outputTokensForCall(ceiling: number, provider: OutputTokenProvider, general: number | undefined): number {
  const own = provider.configuredMaxOutputTokens?.();
  if (own !== undefined && general !== undefined && ceiling >= general) return own;
  return Math.min(ceiling, provider.getMaxOutputTokens() ?? Infinity);
}

/**
 * The turn's request size before saver mode: MAX_OUTPUT_TOKENS when set;
 * otherwise Mercury's default, but at most a quarter of CONTEXT_WINDOW when
 * that is set (servers such as vLLM refuse a request whose prompt plus
 * output cap exceeds the window).
 */
export function outputTokenCeiling(limits: { maxOutputTokens?: number; contextWindow?: number } | undefined, fallback: number): number {
  if (limits?.maxOutputTokens) return limits.maxOutputTokens;
  if (limits?.contextWindow) return Math.max(256, Math.min(fallback, Math.floor(limits.contextWindow / 4)));
  return fallback;
}
