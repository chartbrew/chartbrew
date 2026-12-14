const { formatCompactNumber, formatMetricValue, getGrowth, getStatus } = require("./metrics");
const { projectPreparedSeries } = require("./seriesProjection");
const { buildSeriesStyleMap } = require("./seriesStyles");
const { applyValueFormula, parseValueFormula, toNumericValue } = require("./valueFormula");

function formatMetricGoal(goal, formula) {
  const parsed = parseValueFormula(formula);
  return `${parsed.prefix}${formatCompactNumber(goal)}${parsed.suffix}`;
}

function buildMetricItems({ chart = {}, preparedData, runtimeContext, timezone, visualization }) {
  const projection = projectPreparedSeries({
    chart,
    preparedData,
    runtimeContext,
    timezone: timezone || preparedData.timezone,
    visualization,
  });
  const styles = buildSeriesStyleMap(preparedData, visualization);

  return projection.series.map((series) => {
    const values = series.values || [];
    const current = values.length > 0 ? values[values.length - 1] : null;
    let previous = values.length > 1 ? values[values.length - 2] : null;
    const result = preparedData.results.find((item) => item.id === series.layerId);
    const periodComparison = result?.fields?.some((field) => field.key === "previous");
    if (periodComparison) {
      previous = result.rows.find((row) => row.seriesId === series.id)?.previous;
      if (!preparedData.__valuesFinal) previous = applyValueFormula(previous, series.formula);
    }
    const currentNumber = toNumericValue(current);
    const previousNumber = toNumericValue(previous);
    const comparison = currentNumber === null || (periodComparison && !previousNumber)
      ? null
      : getGrowth(currentNumber, previousNumber, Boolean(chart.invertGrowth), periodComparison);
    const goal = toNumericValue(series.goal);
    const style = styles.get(series.id) || {};

    return {
      color: style.color || null,
      comparison,
      ...(periodComparison && { comparisonLabel: "Compared with the previous period" }),
      formattedGoal: goal === null ? null : formatMetricGoal(goal, series.formula),
      goal,
      id: series.id,
      label: series.label || series.layerName || "Value",
      layerId: series.layerId,
      status: comparison === null ? "neutral" : getStatus(comparison),
      value: typeof current === "string"
        ? current
        : formatMetricValue(current, series.formula),
      valueNumber: currentNumber,
      values: [...values],
    };
  });
}

module.exports = { buildMetricItems };
