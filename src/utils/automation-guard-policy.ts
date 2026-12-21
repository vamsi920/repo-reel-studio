/**
 * Spend accounting shared with the automation guard sidecar, so the app
 * shows the same rolling 24 h spend the guard enforces.
 */
export {
  readRunsSince,
  windowSpend,
} from "../../scripts/automation-guard-policy.mjs";
