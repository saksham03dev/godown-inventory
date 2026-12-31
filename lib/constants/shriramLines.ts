/** Dashboard lines for the SHRIRAM product, keyed by backend code. */

export const SHRIRAM_PRODUCT_NAME_KEY = "shriram";

export const SHRIRAM_LINE_LABELS = {
  coldStore: "SHRIRAM COLD STORE",
  special: "SHRIRAM SPECIAL",
  mix: "SHRIRAM MIX",
} as const;

export type ShriramLineId = keyof typeof SHRIRAM_LINE_LABELS;

const SHRIRAM_CODES: Record<ShriramLineId, readonly string[]> = {
  coldStore: [
    "SRG-22X37",
    "SRG-23X38",
    "SRG-22X36",
    "SRG-23X39",
    "SRG-23X40 OLD",
    "SRG-23X38 OLD",
    "SRG-23X40",
    "SRG-21X37",
    "SRG-20X34",
    "SRG-20X37",
    "SRG-28X45",
    "SRG-22X38",
  ],
  special: [
    "SR-23X40 FULL GREEN",
    "SR 20X36 FULL YELLOW",
    "SR 20X37 FULLYELLOW",
    "SRG -23X40 YELLO0W",
    "SRG-23X40-FULLVIOLET",
  ],
  mix: ["SRG-23X40 NATURAL", "SRG-22X38 CUT SIZE", "SRG- 20X28 CUT SIZE"],
};

/** Trim, collapse spaces, and uppercase so spacing in stored codes still matches. */
export function normalizeBackendCodeKey(code: string): string {
  return code.trim().replace(/\s+/g, " ").toUpperCase();
}

const CODE_TO_LINE = new Map<string, ShriramLineId>();
for (const [lineId, codes] of Object.entries(SHRIRAM_CODES) as [
  ShriramLineId,
  readonly string[],
][]) {
  for (const code of codes) {
    CODE_TO_LINE.set(normalizeBackendCodeKey(code), lineId);
  }
}

export interface ShriramDisplayLine {
  key: string;
  label: string;
}

/** Line header for a SHRIRAM SKU, or null when the code is not assigned. */
export function shriramDisplayLine(
  productNameKey: string,
  productCode: string
): ShriramDisplayLine | null {
  if (productNameKey !== SHRIRAM_PRODUCT_NAME_KEY) return null;
  const lineId = CODE_TO_LINE.get(normalizeBackendCodeKey(productCode));
  if (!lineId) return null;
  return {
    key: `shriram:${lineId}`,
    label: SHRIRAM_LINE_LABELS[lineId],
  };
}
