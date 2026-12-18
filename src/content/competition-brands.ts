export const sparkName = "MSRC Spark";
export const sparkMark = `${sparkName}™`;

// Isolate the Latin mark in Arabic plain text, including native select options.
export const sparkLabel = { en: sparkMark, ar: `هاكاثون \u2066${sparkMark}\u2069` } as const;
