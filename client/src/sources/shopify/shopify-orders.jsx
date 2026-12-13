import React, { useState } from "react";
import PropTypes from "prop-types";
import { Button, Table } from "@heroui/react";
import { useDispatch, useSelector } from "react-redux";

import { runSourceAction } from "../../slices/connection";
import { selectTeam } from "../../slices/team";

function ShopifyOrders({ connectionId, limit }) {
  const dispatch = useDispatch();
  const team = useSelector(selectTeam);
  const [orders, setOrders] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const preview = async () => {
    setLoading(true);
    setError(false);
    try {
      const rows = await dispatch(runSourceAction({
        team_id: team.id,
        connection_id: connectionId,
        action: "previewOrders",
      })).unwrap();
      if (!Array.isArray(rows)) throw new Error();
      setOrders(rows.slice(0, limit));
    } catch {
      setOrders(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="flex min-w-0 flex-col items-start gap-4 p-6">
      <Button variant="secondary" onPress={preview} isPending={loading}>
        Preview orders
      </Button>
      {error && <p role="alert">Could not read orders. Check the store connection and try again.</p>}
      {orders?.length === 0 && <p role="status">This store has no recent orders.</p>}
      {orders?.length > 0 && (
        <Table className="w-full">
          <Table.ScrollContainer>
            <Table.Content aria-label="Recent Shopify orders">
              <Table.Header>
                <Table.Column isRowHeader>Order</Table.Column>
                <Table.Column>Created</Table.Column>
                <Table.Column>Payment</Table.Column>
                <Table.Column>Total</Table.Column>
              </Table.Header>
              <Table.Body>
                {orders.map((row) => (
                  <Table.Row key={row.id} id={row.id}>
                    <Table.Cell>{row.order}{row.test ? " (test)" : ""}{row.cancelledAt ? " (canceled)" : ""}</Table.Cell>
                    <Table.Cell>{new Date(row.createdAt).toLocaleString()}</Table.Cell>
                    <Table.Cell>{row.paymentStatus.toLowerCase().replaceAll("_", " ")}</Table.Cell>
                    <Table.Cell>{new Intl.NumberFormat(undefined, { style: "currency", currency: row.currency }).format(row.total)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      )}
    </section>
  );
}

ShopifyOrders.propTypes = {
  connectionId: PropTypes.number.isRequired,
  limit: PropTypes.number,
};

export default ShopifyOrders;
