import React, { useState } from "react";
import PropTypes from "prop-types";
import { Button, Checkbox, Label, ListBox, Select } from "@heroui/react";
import { useDispatch } from "react-redux";
import { useNavigate, useSearchParams } from "react-router";
import { ButtonSpinner } from "../../components/ButtonSpinner";
import { createFromChartTemplate } from "../../slices/chartTemplate";

function ShopifyTemplateSetup({ teamId, connection, projects, templates, fixedProjectId }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const template = templates?.find((item) => item.source === "shopify" && item.slug === "store-report");
  const available = (projects || []).filter((project) => !project.ghost && project.team_id === teamId);
  const [selection, setSelection] = useState(() => {
    const metric = query.get("metric");
    if (metric) return [metric];
    return fixedProjectId ? null : ["orders_placed"];
  });
  const [selectedProjectId, setSelectedProjectId] = useState(query.get("dashboard") || "");
  const projectId = fixedProjectId ?? selectedProjectId;
  const hasDestination = fixedProjectId != null || available.some((project) => String(project.id) === selectedProjectId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const preset = query.get("period") === "last_30_complete_days" ? "last_30_complete_days" : "last_7_complete_days";

  if (!template) return <p role="status">Loading store charts…</p>;
  const chartIds = template.charts.map((chart) => chart.id);
  const selected = selection ? chartIds.filter((id) => selection.includes(id))
    : template.charts.filter((chart) => chart.defaultSelected !== false).map((chart) => chart.id);

  async function save() {
    setSaving(true);
    setError("");
    const charts = template.charts.filter((chart) => selected.includes(chart.id));
    const range = query.has("start") ? { start: query.get("start"), end: query.get("end") } : { preset };
    try {
      const result = await dispatch(createFromChartTemplate({
        team_id: teamId, source: "shopify", slug: template.slug,
        data: { connection_id: connection.id, dashboard: { type: "existing", project_id: Number(projectId) },
          chart_template_ids: charts.map((chart) => chart.id),
          dataset_template_ids: [...new Set(charts.flatMap((chart) => chart.requiredDatasetIds))],
          report_options: { range, filters: { includeTest: query.get("test") === "true", includeCanceled: query.get("canceled") !== "false" } },
        },
      })).unwrap();
      navigate(`/dashboard/${result.project_id}`, { state: { refreshDashboard: true } });
    } catch {
      setError("Could not add these charts. Check your dashboard access and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Add store charts" className="mt-4 flex flex-col gap-5 rounded-3xl border border-divider bg-surface p-6">
      {fixedProjectId == null && (
        <Select variant="secondary" className="max-w-md" value={selectedProjectId || null} onChange={setSelectedProjectId} isDisabled={saving}>
          <Label>Dashboard</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {available.map((project) => (
                <ListBox.Item key={project.id} id={String(project.id)} textValue={project.name}>
                  {project.name}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      )}
      {[
        ["KPIs", template.charts.filter((chart) => chart.type === "kpi")],
        ["Charts and tables", template.charts.filter((chart) => chart.type !== "kpi")],
      ].filter(([, charts]) => charts.length).map(([label, charts]) => (
        <fieldset key={label}>
          <legend className="mb-2 font-semibold">{label}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {charts.map((chart) => (
              <Checkbox
                key={chart.id}
                variant="secondary"
                className="rounded-xl border border-divider p-4"
                isDisabled={saving}
                isSelected={selected.includes(chart.id)}
                onChange={(checked) => {
                  setSelection(checked ? [...selected, chart.id] : selected.filter((id) => id !== chart.id));
                }}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  {chart.name}
                </Checkbox.Content>
              </Checkbox>
            ))}
          </div>
        </fieldset>
      ))}
      <Button
        className="self-start"
        variant="primary"
        isPending={saving}
        isDisabled={saving || !hasDestination || !selected.length}
        onPress={save}
      >
        {saving && <ButtonSpinner />}
        {saving ? "Adding charts…" : "Add to dashboard"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

ShopifyTemplateSetup.propTypes = {
  teamId: PropTypes.number, connection: PropTypes.object, projects: PropTypes.array, templates: PropTypes.array,
  fixedProjectId: PropTypes.number,
};

export default ShopifyTemplateSetup;
