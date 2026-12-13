const BigNumber = require("bignumber.js");
const { DateTime } = require("luxon");

const salesMetrics = {
  total_sales: { label: "Total sales", resource: "sales" },
  net_sales: { label: "Net sales", resource: "sales" },
  discounts: { label: "Discounts", resource: "sales" },
  average_order_value: { label: "Average order value", resource: "sales" },
  sales_breakdown: { label: "Sales breakdown", resource: "sales", grouped: true },
  product_sales: { label: "Net sales by product", resource: "sales", grouped: true },
  channel_sales: { label: "Total sales by channel", resource: "sales", grouped: true },
  orders_by_destination: { label: "Orders by shipping country", resource: "destinations", grouped: true },
};

const zero = new BigNumber(0);
const componentNames = ["Gross sales", "Discounts", "Sales reversals", "Shipping", "Taxes", "Duties", "Fees", "Adjustments"];
const types = { SHIPPING: "Shipping", DUTY: "Duties", FEE: "Fees", ADDITIONAL_FEE: "Fees", ADJUSTMENT: "Adjustments" };

const channelNames = new Map([["web", "Online Store"], ["pos", "Point of Sale"], ["shopify_draft_order", "Draft Orders"]]);

function bucket() {
  return { orders: 0, initialMerchandise: zero, total_sales: zero, net_sales: zero, discounts: zero };
}

function valueOf(bucket, metric) {
  if (metric === "average_order_value") {
    return bucket.orders ? bucket.initialMerchandise.div(bucket.orders).decimalPlaces(2).toNumber() : null;
  }
  return bucket[metric].toNumber();
}

function add(map, key, amount) {
  map.set(key, (map.get(key) || zero).plus(amount));
}

function salesReport(orders, config, shop, coverage, { start, end, filters, metric }) {
  const days = Math.round(end.diff(start, "days").days);
  const previousStart = start.minus({ days });
  const dayTotals = new Map();
  const current = bucket();
  const previous = bucket();
  const components = new Map(componentNames.map((name) => [name, zero]));
  const products = new Map();
  const channels = new Map();
  const countries = new Map();
  const currency = shop.currencyCode;
  const complete = (from, until) => from.toMillis() >= Date.parse(coverage.start) && until.toMillis() <= Date.parse(coverage.end);
  const countryRow = (name) => {
    if (!countries.has(name)) countries.set(name, { orders: 0, netSales: zero });
    return countries.get(name);
  };

  function bucketsFor(date) {
    if (date < start) return [previous];
    const day = date.toISODate();
    if (!dayTotals.has(day)) dayTotals.set(day, bucket());
    return [current, dayTotals.get(day)];
  }

  function recordOrder(order) {
    if ((!filters.includeTest && order.test) || (filters.includeCanceled === false && order.cancelledAt)) return;
    if (!Array.isArray(order.sales)) throw new Error("Refresh the store to import its sales history.");
    if (config.resource === "destinations" && !Object.hasOwn(order, "country")) {
      throw new Error("Allow the Shopify app to read shipping countries, then refresh the store.");
    }
    const country = order.country || "Unknown";
    const placed = DateTime.fromISO(order.createdAt, { zone: shop.ianaTimezone });
    if (placed >= previousStart && placed < end) {
      for (const item of bucketsFor(placed)) item.orders += 1;
      if (placed >= start) countryRow(country).orders += 1;
    }

    order.sales.forEach((sale) => {
      const date = DateTime.fromISO(sale.date, { zone: shop.ianaTimezone });
      if (date < previousStart || date >= end || ["GIFT_CARD", "TIP"].includes(sale.type)) return;
      if (sale.currency !== currency) throw new Error("Select a period with one shop currency.");
      const amount = new BigNumber(sale.amount);
      const tax = new BigNumber(sale.tax);
      const discount = new BigNumber(sale.discount).abs();
      const net = amount.minus(tax);
      const product = sale.type === "PRODUCT";
      const reversal = sale.action === "RETURN";
      if (!product && !types[sale.type]) throw new Error("The report contains an unsupported Shopify sale type.");
      for (const item of bucketsFor(date)) {
        item.total_sales = item.total_sales.plus(amount);
        if (product || sale.type === "ADJUSTMENT") item.net_sales = item.net_sales.plus(net);
        if (product && !reversal) item.discounts = item.discounts.plus(discount);
        if (product && sale.reason === "ORDER") item.initialMerchandise = item.initialMerchandise.plus(net);
      }
      if (date < start) return;
      add(channels, channelNames.get(order.channel) || order.channel || "Unknown", amount);
      add(components, "Taxes", tax);
      if (product || sale.type === "ADJUSTMENT") {
        const row = countryRow(country);
        row.netSales = row.netSales.plus(net);
      }
      if (product) {
        add(products, sale.product || "Unknown product", net);
        if (reversal) {
          add(components, "Sales reversals", net);
        } else {
          add(components, "Gross sales", net.plus(discount));
          add(components, "Discounts", discount.negated());
        }
      } else {
        add(components, types[sale.type], net);
      }
    });
  }

  for (const order of orders) recordOrder(order);

  const ranked = (map, field) => [...map].map(([name, value]) => ({ [field]: name, value: value.toNumber(), currency }))
    .sort((a, b) => b.value - a.value || a[field].localeCompare(b[field]));
  let data = [];
  const comparison = [];
  if (metric.grouped && !complete(start, end)) {
    if (config.metric === "sales_breakdown") {
      data = componentNames.map((component) => ({ component, value: null, currency, coverage: "Incomplete history" }));
    }
  } else if (config.metric === "orders_by_destination") {
    data = [...countries].map(([country, { orders, netSales }]) => ({ country, orders, netSales: netSales.toNumber(), currency }))
      .sort((a, b) => b.orders - a.orders || a.country.localeCompare(b.country));
  } else if (config.metric === "product_sales") {
    data = ranked(products, "product");
  } else if (config.metric === "channel_sales") {
    data = ranked(channels, "channel");
  } else if (config.metric === "sales_breakdown") {
    data = [...components].map(([component, amount]) => ({ component, value: amount.toNumber(), currency }));
  } else {
    const value = complete(start, end) ? valueOf(current, config.metric) : null;
    const baseline = complete(previousStart, start) ? valueOf(previous, config.metric) : null;
    const change = value != null && baseline != null ? new BigNumber(value).minus(baseline) : null;
    const percent = change && baseline ? change.times(100).div(Math.abs(baseline)).decimalPlaces(1).toNumber() : null;
    comparison.push({ currency, value, previous: baseline, change: change?.toNumber() ?? null, percent });
    if (config.mode === "total") {
      data = [{ value, currency, previous: baseline, changePercent: percent }];
    } else {
      for (let day = start; day < end; day = day.plus({ days: 1 })) {
        const period = day.toISODate();
        const covered = complete(day, day.plus({ days: 1 }));
        const totals = dayTotals.get(period);
        const dailyValue = totals || covered ? valueOf(totals || bucket(), config.metric) : null;
        data.push({ period, value: dailyValue, currency, complete: covered });
      }
    }
  }
  return { data, metadata: { metric: config.metric, shopId: shop.id, currency, timeZone: shop.ianaTimezone, coverage,
    start: start.toISODate(), endExclusive: end.toISODate(), previousStart: previousStart.toISODate(),
    previousEnd: start.minus({ days: 1 }).toISODate(), comparison, complete: complete(start, end),
    ...(metric.grouped && { basis: "Orders in the imported history" }) } };
}

module.exports = { salesMetrics, salesReport };
