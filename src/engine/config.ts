import type { DrawConfig, DrawInput } from './types';

/**
 * Default weights, in the brief's priority order. Sit-out fairness is set
 * high enough that no quality gain can outweigh it, so it behaves as a rule
 * rather than a preference. The rest trade off against each other.
 */
export const DEFAULT_CONFIG: DrawConfig = {
  weights: {
    sitOutThisSession: 10_000,
    sitOutFewerGames: 1_000,
    sitOutRecent: 100,
    teamBalance: 10,
    levelSpread: 2,
    levelPreferenceBase: 80,
    levelPreference: 40,
    partnerRepeat: 60,
    opponentRepeat: 15,
    gameStyle: 12,
    doublesFormat: 20,
    singlesRepeat: 20,
    partnerRequest: 30,
    apartRequest: 80,
    courtRepeat: 2,
  },
  sameLevelBand: 2,
  recentFactor: 0.5,
  recentHalfLifeDays: 7,
  lookbackDays: 28,
  allowSingles: true,
  teamGapAmber: 2,
  teamGapRed: 3.5,
  iterations: 20_000,
  restarts: 4,
};

export function resolveConfig(overrides: DrawInput['config']): DrawConfig {
  if (!overrides) return DEFAULT_CONFIG;
  const { weights, ...rest } = overrides;
  return {
    ...DEFAULT_CONFIG,
    ...rest,
    weights: { ...DEFAULT_CONFIG.weights, ...weights },
  };
}
