/** Score thresholds for the call, from how past IPOs in each score band listed. */
export const APPLY_FROM = 60;
export const CONSIDER_FROM = 40;

export type Call = "apply" | "consider" | "avoid";

export const callFor = (score: number): Call => (score >= APPLY_FROM ? "apply" : score >= CONSIDER_FROM ? "consider" : "avoid");
