import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { BackNavButton } from "#/components/shared/buttons/back-nav-button";
import {
  automationListPath,
  getInterfaceCopy,
} from "#/manifests/automation-interface";
import { interfaceText } from "#/manifests/automation-interface-copy";

export function BackLink() {
  const { t } = useTranslation("openhands");

  return (
    <BackNavButton to={automationListPath()}>
      {interfaceText(
        t,
        getInterfaceCopy().detailBackLabel,
        I18nKey.AUTOMATIONS$DETAIL$BACK_TO_LIST,
      )}
    </BackNavButton>
  );
}
