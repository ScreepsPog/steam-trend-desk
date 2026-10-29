/** China fit levels, shared by lib/china.ts, game ideas and idea checks (no imports, so no import cycles). */
export const LEVELS = ["strong", "good", "weak"] as const;
export type Level = (typeof LEVELS)[number];
