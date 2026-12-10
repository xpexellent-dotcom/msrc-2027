export const DECISION_INSTRUCTION_LIMIT = 4000;

export function isDecisionInstructions(value: unknown): value is string {
  return typeof value === "string" && value.length <= DECISION_INSTRUCTION_LIMIT * 2
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
    && [...value].length <= DECISION_INSTRUCTION_LIMIT;
}

export function isArabicDecisionInstructions(english: string, arabic: unknown): arabic is string {
  return !!english.trim() && isDecisionInstructions(arabic) && /[ء-غف-يٮ-ٯٱ-ۓ]/u.test(arabic)
    && arabic.trim() !== english.trim();
}
