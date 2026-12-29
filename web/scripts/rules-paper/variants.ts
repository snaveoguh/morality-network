import { LIVE, type Rules } from "./engine";

export const RULE_NAMES: Array<[keyof Rules, string]> = [
  ["exchangeStop", "stop always on"],
  ["riskSizing", "size from the stop"],
  ["makerFirst", "maker orders first"],
  ["runner", "half off, let the rest run"],
  ["brakes", "daily and weekly brakes"],
];

export const ALL: Rules = { exchangeStop: true, riskSizing: true, makerFirst: true, runner: true, brakes: true };

/** Fixed before any result was seen: live, each rule alone, all, all minus one. */
export const VARIANTS: Array<{ id: string; label: string; rules: Rules }> = [
  { id: "live", label: "Current settings", rules: LIVE },
  ...RULE_NAMES.map(([k, name], i) => ({ id: `only${i + 1}`, label: `Only ${name}`, rules: { ...LIVE, [k]: true } })),
  { id: "all", label: "All five", rules: ALL },
  ...RULE_NAMES.map(([k, name], i) => ({ id: `no${i + 1}`, label: `All but ${name}`, rules: { ...ALL, [k]: false } })),
];
