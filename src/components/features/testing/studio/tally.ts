import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import type { SuiteTally } from "#/lib/testing/report";

/** "12/14 passed", "9 findings", "3 scenarios": whatever the tool measured. */
export function useTallyLabel(): (tally: SuiteTally) => string {
  const { t } = useTranslation("openhands");
  return (tally) => {
    switch (tally.unit) {
      case "findings":
        return t(I18nKey.TESTING$FINDINGS_COUNT, { count: tally.total });
      case "scenarios":
        return t(I18nKey.TESTING$SCENARIO_COUNT, { count: tally.total });
      default:
        return t(I18nKey.TESTING$SUITE_COUNTS, {
          passed: tally.passed,
          total: tally.total,
        });
    }
  };
}
