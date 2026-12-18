import type { TFunction } from "i18next";
import { I18nKey } from "#/i18n/declaration";

/**
 * Synth's "2 entities · 1 relation · 1 rule" lines. Each count goes through
 * its own pluralised key, so a model with one rule never reads "1 rules"
 * (one string with several numbers cannot pick a plural form per number).
 */
const SEPARATOR = " · ";

type T = TFunction<"openhands">;

export function synthModelSummary(
  t: T,
  counts: { entities: number; relations: number; rules: number },
): string {
  return [
    t(I18nKey.SYNTH$ENTITY_COUNT, { count: counts.entities }),
    t(I18nKey.SYNTH$RELATION_COUNT, { count: counts.relations }),
    t(I18nKey.SYNTH$RULE_COUNT, { count: counts.rules }),
  ].join(SEPARATOR);
}

export function synthEntitySummary(
  t: T,
  counts: { fields: number; relations: number },
): string {
  return [
    t(I18nKey.SYNTH$FIELD_COUNT, { count: counts.fields }),
    t(I18nKey.SYNTH$RELATION_COUNT, { count: counts.relations }),
  ].join(SEPARATOR);
}

export function synthDocumentSummary(
  t: T,
  counts: { entities: number; fields: number; rules: number },
): string {
  return [
    t(I18nKey.SYNTH$ENTITY_COUNT, { count: counts.entities }),
    t(I18nKey.SYNTH$FIELD_COUNT, { count: counts.fields }),
    t(I18nKey.SYNTH$RULE_COUNT, { count: counts.rules }),
  ].join(SEPARATOR);
}
