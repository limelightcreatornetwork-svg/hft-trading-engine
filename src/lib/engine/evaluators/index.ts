import type { StrategyEvaluator } from '../types';
import { priceThresholdEvaluator } from './price-threshold';
import { rsiEvaluator } from './rsi';
import { maCrossoverEvaluator } from './ma-crossover';
import { macdEvaluator } from './macd';

const evaluatorRegistry: Record<string, StrategyEvaluator> = {
  price_threshold: priceThresholdEvaluator,
  rsi: rsiEvaluator,
  ma_crossover: maCrossoverEvaluator,
  macd: macdEvaluator,
};

export function getEvaluator(type: string): StrategyEvaluator | undefined {
  return evaluatorRegistry[type];
}

export { evaluatorRegistry };
