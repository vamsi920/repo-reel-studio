import type { TFunction } from "i18next";
import { I18nKey } from "#/i18n/declaration";
import type { CodeGraphNode } from "#/lib/codegraph/codegraph-types";

/**
 * The line under a node's name. The analyzer fills a folder's summary with an
 * English "N items"; that and a missing summary are counted here instead, so
 * the words follow the app's language and the number.
 */
export function nodeSummary(node: CodeGraphNode, t: TFunction): string {
  const isCountOnly = node.level === "module" || !node.summary;
  return isCountOnly && node.childCount > 0
    ? t(I18nKey.CODEGRAPH$ITEM_COUNT, { count: node.childCount })
    : node.summary;
}
