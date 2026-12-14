import React, { useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Checkbox, Input, Label, ListBox, Select, Table, TextField } from "@heroui/react";

const reports = [
  ["recent", "Latest 25 orders", "orders"],
  ["total_sales", "Total sales", "sales"],
  ["net_sales", "Net sales", "sales"],
  ["discounts", "Discounts", "sales"],
  ["average_order_value", "Average order value", "sales"],
  ["orders_by_destination", "Orders by shipping country", "destinations", "One row per country"],
  ["product_sales", "Net sales by product title", "sales", "One row per product title"],
  ["channel_sales", "Total sales by channel", "sales", "One row per channel"],
  ["sales_breakdown", "Sales breakdown", "sales", "One row per component"],
  ["orders_placed", "Orders placed", "orders"],
  ["successful_refunds", "Successful refunds", "refunds"],
  ["open_fulfillment", "Open fulfillment backlog", "fulfillment"],
  ["cancellations", "Cancellations", "orders"],
  ["current_order_value", "Current order value", "orders"],
];
const periods = [["last_7_complete_days", "Last 7 complete days"], ["last_30_complete_days", "Last 30 complete days"], ["custom", "Custom dates"]];
const defaults = { source: "shopify", metric: "orders_placed", resource: "orders", interval: "day",
  mode: "metric", range: { preset: "last_30_complete_days" }, filters: {} };

function ReportSelect({ label, value, choices, onChange }) {
  return (
    <Select variant="secondary" value={value} onChange={onChange} className="min-w-44 flex-1">
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {choices.map(([id, text]) => (
            <ListBox.Item key={id} id={id} textValue={text}>
              {text}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

ReportSelect.propTypes = { label: PropTypes.string, value: PropTypes.string, choices: PropTypes.array, onChange: PropTypes.func };

function ShopifyReportBuilder({ dataRequest, onConfigurationChange, onTestConfiguration, onDelete }) {
  const config = dataRequest.configuration?.source === "shopify" ? dataRequest.configuration : null;
  const metric = config?.metric || "recent";
  const reportType = reports.find(([key]) => key === metric);
  const grouped = reportType?.[3];
  const backlog = metric === "open_fulfillment";
  const [customDates, setCustomDates] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const previewId = useRef(0);
  const rows = result?.data || [];
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const columnLabels = {
    period: "Date",
    value: reportType?.[1], country: "Shipping country", orders: "Orders", netSales: "Net sales",
    previous: "Previous period", changePercent: "Change (%)",
    complete: "Full day of data",
  };

  function clearPreview() {
    previewId.current += 1;
    setResult(null);
    setError(false);
    setLoading(false);
  }

  function update(configuration) {
    clearPreview();
    onConfigurationChange(configuration);
  }

  async function preview() {
    const id = ++previewId.current;
    setLoading(true);
    setError(false);
    try {
      const payload = await onTestConfiguration();
      if (!Array.isArray(payload?.data)) throw new Error();
      if (id === previewId.current) setResult(payload);
    } catch {
      if (id === previewId.current) {
        setResult(null);
        setError(true);
      }
    } finally {
      if (id === previewId.current) setLoading(false);
    }
  }

  return (
    <section aria-label="Shopify dataset" className="flex min-w-0 flex-col gap-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-end gap-3">
        <ReportSelect
          label="Data"
          value={metric}
          choices={reports}
          onChange={(key) => {
            setCustomDates(null);
            const resource = reports.find(([id]) => id === key)[2];
            update(key === "recent" ? null : { ...defaults, ...config, metric: key, resource, mode: "metric" });
          }}
        />
        {config && !backlog && (
          <ReportSelect
            label="Period"
            value={customDates ? "custom" : config.range?.preset || "custom"}
            choices={periods}
            onChange={(preset) => {
              if (preset === "custom") {
                setCustomDates({ start: "", end: "" });
              } else {
                setCustomDates(null);
                update({ ...config, range: { preset } });
              }
            }}
          />
        )}
        {config && !grouped && (
          <ReportSelect
            label="Dataset rows"
            value={config.mode}
            choices={[
              ["metric", backlog ? "One row per age group" : "Daily totals"],
              ["total", backlog ? "Current total" : "Period total"],
              ...(config.resource === "sales" ? [] : [["rows", "Individual records"]]),
            ]}
            onChange={(mode) => update({ ...config, mode })}
          />
        )}
      </div>
      {config && !backlog && (customDates || !config.range?.preset) && (
        <div className="flex flex-wrap items-end gap-3">
          {[["start", "Start date"], ["end", "End date"]].map(([field, text]) => (
            <TextField
              key={field}
              value={(customDates || config.range)?.[field] || ""}
              onChange={(value) => setCustomDates({ ...(customDates || config.range), [field]: value })}
            >
              <Label>{text}</Label>
              <Input type="date" variant="secondary" />
            </TextField>
          ))}
          <Button
            variant="secondary"
            isDisabled={!customDates?.start || !customDates?.end || customDates.end < customDates.start}
            onPress={() => {
              update({ ...config, range: customDates });
              setCustomDates(null);
            }}
          >
            Apply dates
          </Button>
        </div>
      )}
      {config && (
        <div className="flex flex-wrap gap-5">
          {[["includeTest", "Include test orders", false], ["includeCanceled", "Include canceled orders", true]]
            .filter(([key]) => !backlog || key !== "includeCanceled")
            .map(([key, text, fallback]) => (
              <Checkbox
                key={key}
                variant="secondary"
                isSelected={config.filters?.[key] ?? fallback}
                onChange={(value) => update({ ...config, filters: { ...config.filters, [key]: value } })}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  {text}
                </Checkbox.Content>
              </Checkbox>
            ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Dataset preview</h3>
          <p className="text-sm text-muted">These are the rows a chart will use from this dataset.</p>
        </div>
        <Button variant="secondary" isPending={loading} isDisabled={Boolean(customDates)} onPress={preview}>
          {result ? "Re-run test" : "Run test"}
        </Button>
      </div>
      {error && <p role="alert">Could not load the sample. Check the connection and run the test again.</p>}
      {result?.metadata?.refreshFailed && <p role="status">Refresh failed. Showing the last available data.</p>}
      {result && (!rows.length || (grouped && result.metadata?.complete === false)) && (
        <p role="status">
          {result.metadata?.complete === false
            ? "The store import does not cover this period. Choose a shorter date range."
            : "No rows match this configuration."}
        </p>
      )}
      {rows.length > 0 && (
        <div className="min-w-0">
          <p className="mb-2 text-sm text-muted">Up to 20 sample rows</p>
          <Table>
            <Table.ScrollContainer>
              <Table.Content aria-label="Dataset preview">
                <Table.Header>
                  {columns.map((column, index) => (
                    <Table.Column key={column} id={column} isRowHeader={index === 0}>
                      {columnLabels[column] || column}
                    </Table.Column>
                  ))}
                </Table.Header>
                <Table.Body>
                  {rows.map((row, index) => (
                    <Table.Row key={index} id={index}>
                      {columns.map((column) => (
                        <Table.Cell key={column}>{row[column] == null ? "—" : String(row[column])}</Table.Cell>
                      ))}
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </div>
      )}
      <Button className="self-start" variant="danger-soft" onPress={onDelete}>Delete request</Button>
    </section>
  );
}

ShopifyReportBuilder.propTypes = {
  dataRequest: PropTypes.object.isRequired,
  onConfigurationChange: PropTypes.func.isRequired,
  onTestConfiguration: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
};

export default ShopifyReportBuilder;
