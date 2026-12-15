import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import type { MissionMetric } from "#/lib/bots/model";

const WIDTH = 300;
const HEIGHT = 64;
const PAD = 6;

const show = (value: number, unit: string) =>
  `${Number(value.toFixed(2)).toLocaleString()}${unit ? ` ${unit}` : ""}`;

/** The mission's number over time, against its target. */
export function MetricChart({ metric }: { metric: MissionMetric }) {
  const { t } = useTranslation("openhands");
  const { readings, target, unit } = metric;
  const latest = readings.at(-1);
  const values = [
    ...readings.map((reading) => reading.value),
    ...(target === null ? [] : [target]),
  ];
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const x = (index: number) =>
    PAD + (index / Math.max(1, readings.length - 1)) * (WIDTH - PAD * 2);
  const y = (value: number) =>
    HEIGHT - PAD - ((value - low) / span) * (HEIGHT - PAD * 2);

  return (
    <div
      data-testid="bot-metric"
      className="flex flex-col gap-1 rounded-lg bg-[color-mix(in_srgb,var(--nb-primary)_6%,transparent)] p-3"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-xs text-[var(--text-secondary)]">
          {metric.name}
        </span>
        {target !== null ? (
          <span className="shrink-0 text-[11px] text-[var(--text-tertiary)]">
            {t(I18nKey.BOTS$METRIC_TARGET, { value: show(target, unit) })}
          </span>
        ) : null}
      </div>
      <span className="text-xl font-semibold tabular-nums">
        {latest ? show(latest.value, unit) : t(I18nKey.BOTS$METRIC_NONE)}
      </span>
      {readings.length > 1 ? (
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-16 w-full"
          role="img"
          aria-label={metric.name}
        >
          {target !== null ? (
            <line
              x1={PAD}
              x2={WIDTH - PAD}
              y1={y(target)}
              y2={y(target)}
              stroke="var(--text-tertiary)"
              strokeDasharray="4 4"
            />
          ) : null}
          <polyline
            fill="none"
            stroke="var(--nb-primary)"
            strokeWidth={2}
            strokeLinejoin="round"
            points={readings
              .map((reading, index) => `${x(index)},${y(reading.value)}`)
              .join(" ")}
          />
          {readings.map((reading, index) => (
            <circle
              key={reading.at}
              cx={x(index)}
              cy={y(reading.value)}
              r={3}
              fill="var(--nb-primary)"
            >
              <title>{`${show(reading.value, unit)} · ${reading.source}`}</title>
            </circle>
          ))}
        </svg>
      ) : null}
      {latest ? (
        <span className="truncate text-[11px] text-[var(--text-tertiary)]">
          {latest.source}
        </span>
      ) : null}
    </div>
  );
}
