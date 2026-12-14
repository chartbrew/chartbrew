import React, { useState } from "react";
import { Button, Label, ListBox, Modal, Select, Spinner, Surface } from "@heroui/react";
import { LuArrowLeft, LuExternalLink, LuFileChartColumn, LuPlus } from "react-icons/lu";
import { useSelector } from "react-redux";
import { Link, useParams } from "react-router";
import { selectTeam } from "../../../slices/team";
import ShopifyConnectionForm from "../../../sources/shopify/shopify-connection-form";
import { requestStoreSettings, useStoreSettings } from "../shopifyStores";

function StorePermissions({ path }) {
  const { data, setData, error, retry } = useStoreSettings(path);
  const [selected, setSelected] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  const disconnecting = removing?.action === "disconnect";

  function dismiss() {
    setFeedback("");
    setRemoving(null);
  }

  async function save(options) {
    setSaving(true);
    setFeedback("");
    try {
      const result = await requestStoreSettings(path, options);
      if (result.disconnected) retry();
      else setData(result);
      setSelected(null);
      setRemoving(null);
    } catch (e) {
      setFeedback(e.message);
    } finally {
      setSaving(false);
    }
  }

  function change(projectId, allowed) {
    return save({ method: "PATCH", body: JSON.stringify({ projectId, allowed }) });
  }

  if (error) return <div role="alert" className="flex items-center gap-3">
    {error}
    <Button size="sm" variant="secondary" onPress={retry}>Try again</Button>
  </div>;
  if (!data) return <Spinner aria-label="Loading store settings" />;

  const approved = data.reports.filter((item) => item.allowed);
  const available = data.reports.filter((item) => !item.allowed);

  return (
    <>
      <header className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="wrap-anywhere font-tight text-2xl font-semibold">{data.domain}</h1>
          <p className="text-sm text-muted">{data.connected ? "Connected to Shopify" : "Disconnected from Shopify"}</p>
        </div>
        <a href={data.appUrl} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 text-sm font-medium text-accent">
          Open in Shopify
          <LuExternalLink aria-hidden size={16} />
        </a>
      </header>
      <section className="flex flex-col gap-4 border-t border-divider pt-5">
        <div>
          <h2 id="approved-reports" className="text-lg font-semibold">Approved reports ({approved.length})</h2>
          <p className="text-sm text-muted">
            Add the reports this store can use. In Shopify, store admins choose which reports staff with app access can see and which one opens first.
          </p>
        </div>
        {!data.connected && <p>Reconnect the store in Shopify to change its report permissions.</p>}
        {!approved.length && <p className="text-sm text-muted">No reports approved for this store.</p>}
        {approved.length > 0 && (
          <ul aria-labelledby="approved-reports" className="grid gap-2">
            {approved.map((item) => (
              <li key={item.id} className="flex flex-col items-start gap-3 rounded-2xl bg-surface-secondary p-3 sm:flex-row sm:items-center sm:px-4">
                <div className="flex min-w-0 max-w-full items-center gap-3 sm:flex-1">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface">
                    <LuFileChartColumn aria-hidden size={20} />
                  </span>
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-semibold">{item.name}</p>
                    <p className="text-sm text-muted">{item.main ? "Main report in Shopify" : item.shown ? "Shown in Shopify" : "Available to store admins"}</p>
                  </div>
                </div>
                {data.connected && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="bg-surface"
                    isDisabled={saving}
                    onPress={() => {
                      setFeedback("");
                      setRemoving(item);
                    }}
                  >
                    Remove access
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {data.connected && available.length > 0 && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (selected && !saving) change(Number(selected), true);
          }}>
            <Select className="w-full sm:max-w-sm" variant="secondary" value={selected} onChange={setSelected} placeholder="Choose a team report" isDisabled={saving}>
              <Label>{approved.length ? "Add another report" : "Add your first report"}</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {available.map((item) => (
                    <ListBox.Item id={String(item.id)} key={item.id} textValue={item.name}>{item.name}</ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
            <Button type="submit" isDisabled={!selected || saving} isPending={saving && !removing}>
              <LuPlus aria-hidden size={16} />
              Add report
            </Button>
          </form>
        )}
        {feedback && !removing && <p role="alert">{feedback}</p>}
        {data.connected && approved.length > 0 && !available.length && (
          <p className="text-sm text-muted">All team reports are on this list.</p>
        )}
      </section>
      {data.connected && (
        <footer className="flex justify-end">
          <Button variant="secondary" size="sm" isDisabled={saving} onPress={() => { setFeedback(""); setRemoving({ action: "disconnect" }); }}>
            Disconnect store
          </Button>
        </footer>
      )}
      <Modal>
        <Modal.Backdrop isOpen={Boolean(removing)} onOpenChange={(open) => { if (!open && !saving) dismiss(); }}>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>{disconnecting ? `Disconnect ${data.domain}?` : `Remove access to ${removing?.name}?`}</Modal.Header>
              <Modal.Body>
                {disconnecting
                  ? "Staff will lose access to all shared reports. Chartbrew will stop importing orders and remove the orders and refunds imported through this connection."
                  : "This store will lose access to the report in Shopify."}
                {feedback && <p role="alert">{feedback}</p>}
              </Modal.Body>
              <Modal.Footer>
                <Button variant="secondary" isDisabled={saving} onPress={dismiss}>Cancel</Button>
                <Button variant="danger" isPending={saving} onPress={() => disconnecting ? save({ method: "DELETE" }) : change(removing.id, false)}>
                  {disconnecting ? "Disconnect store" : "Remove access"}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </>
  );
}

export default function ShopifyIntegration() {
  const { storeId } = useParams();
  const team = useSelector(selectTeam);
  return (
    <Surface className="flex w-full min-w-0 max-w-4xl flex-col gap-5 rounded-3xl border border-divider bg-surface p-4 sm:p-6">
      <Link to="/integrations" className="flex w-fit items-center gap-2 text-foreground">
        <span className="rounded-lg bg-surface-tertiary p-1">
          <LuArrowLeft aria-hidden size={18} className="text-foreground" />
        </span>
        <span className="font-semibold text-foreground">Back to integrations</span>
      </Link>
      {storeId === "connect"
        ? <ShopifyConnectionForm key={team.id} hostedOnly />
        : <StorePermissions key={`${team.id}/${storeId}`} path={`/team/${team.id}/shopify/stores/${storeId}`} />}
    </Surface>
  );
}
