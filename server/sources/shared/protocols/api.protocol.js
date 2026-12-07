const querystring = require("querystring");
const sourceExecution = require("../../../modules/sourceExecution");
const { parseSourceResponse } = require("../../../modules/sourceResponse");
const moment = require("moment");

const db = require("../../../models/models");
const paginateRequests = require("../../../modules/paginateRequests");
const safeRequest = require("../../../modules/safeRequest");
const determineType = require("../../../modules/determineType");
const drCacheController = require("../../../controllers/DataRequestCacheController");
const { applyApiVariables, convertApiVariableValue } = require("./api.variables");
const { getReplacementValue, replaceVariablePlaceholders } = require("../variables/stringVariables");
const { buildChartRuntimeContext } = require("../../../modules/chartRuntimeFilters");
const {
  sanitizeSnippet,
  serializeResponsePreview,
} = require("../../../modules/updateAudit");
const {
  checkAndGetCache,
  completeConnectorAudit,
  failConnectorAudit,
} = require("../connectorRuntime");

const getMomentObj = (timezone) => {
  if (timezone) {
    return (...args) => moment(...args).tz(timezone);
  }

  return (...args) => moment.utc(...args);
};

function buildApiPolicyContext(source, connection, overrides = {}) {
  const context = {
    source,
    teamId: overrides.teamId || connection?.team_id || null,
    connectionId: overrides.connectionId || connection?.id || null,
  };

  if (typeof overrides.allowPrivateHost === "boolean") {
    context.allowPrivateHost = overrides.allowPrivateHost;
  } else if (overrides.allowPrivateHost === null) {
    context.allowPrivateHost = null;
  } else if (typeof connection?.allowPrivateHost === "boolean") {
    context.allowPrivateHost = connection.allowPrivateHost;
  } else {
    context.allowPrivateHost = null;
  }

  return context;
}

function isArrayPresent(responseData) {
  let arrayFound = false;
  Object.keys(responseData).forEach((k1) => {
    if (determineType(responseData[k1]) === "array") {
      arrayFound = true;
    }

    if (!arrayFound && determineType(responseData[k1]) === "object") {
      Object.keys(responseData[k1]).forEach((k2) => {
        if (determineType(responseData[k1][k2]) === "array") {
          arrayFound = true;
        }

        if (!arrayFound && determineType(responseData[k1][k2]) === "object") {
          Object.keys(responseData[k1][k2]).forEach((k3) => {
            if (determineType(responseData[k1][k2][k3]) === "array") {
              arrayFound = true;
            }
          });
        }
      });
    }
  });

  return arrayFound;
}

async function getSavedConnection(connectionOrId) {
  const connectionId = typeof connectionOrId === "object" ? connectionOrId?.id : connectionOrId;

  if (!connectionId) {
    return connectionOrId;
  }

  const savedConnection = await db.Connection.findByPk(connectionId);
  return savedConnection || connectionOrId;
}

function getApiTestOptions(connection) {
  if (connection.type !== "api") return false;

  const testOptions = {
    url: connection.host,
    method: "GET",
    headers: {},
    resolveWithFullResponse: true,
  };

  let globalHeaders = connection.options;
  if (connection.getHeaders) {
    globalHeaders = connection.getHeaders(connection);
  } else if (connection.authentication && connection.authentication.type === "bearer_token") {
    testOptions.headers.authorization = `Bearer ${connection.authentication.token}`;
  }

  if (globalHeaders && globalHeaders.length > 0) {
    for (const option of globalHeaders) {
      testOptions.headers[Object.keys(option)[0]] = option[Object.keys(option)[0]];
    }
  }

  if (connection.authentication && connection.authentication.type === "basic_auth") {
    testOptions.auth = {
      user: connection.authentication.user,
      pass: connection.authentication.pass,
    };
  }

  return testOptions;
}

function testApi(data, policyContext = {}) {
  const testOpt = getApiTestOptions(data);
  return safeRequest(testOpt, policyContext);
}

function testUnsavedConnection({ connection }) {
  if (connection.type !== "api") {
    return Promise.reject(new Error("No request type specified"));
  }

  return testApi(connection, buildApiPolicyContext(
    "connection_type_test",
    null,
    {
      teamId: connection.team_id || null,
      connectionId: null,
      allowPrivateHost: null,
    }
  ));
}

async function testConnection({ connection }) {
  const savedConnection = await getSavedConnection(connection);
  const response = await testApi(
    savedConnection,
    buildApiPolicyContext("connection_test", savedConnection)
  );

  if (response.statusCode < 300) {
    return { success: true };
  }

  throw new Error(400);
}

async function previewDataRequest({
  connection,
  dataRequest,
  itemsLimit,
  items,
  offset,
  pagination,
  paginationField,
}) {
  const savedConnection = await getSavedConnection(connection);
  const limit = itemsLimit ? parseInt(itemsLimit, 10) : 0;
  const policyContext = buildApiPolicyContext("api_request_test", savedConnection);
  const tempUrl = `${savedConnection.getApiUrl(savedConnection)}${dataRequest.route || ""}`;
  const queryParams = querystring.parse(tempUrl.split("?")[1]);

  let url = tempUrl;
  if (url.indexOf("?") > -1) {
    url = tempUrl.substring(0, tempUrl.indexOf("?"));
  }

  const options = {
    url,
    method: dataRequest.method || "GET",
    headers: {},
    qs: queryParams,
    resolveWithFullResponse: true,
    simple: false,
  };

  let headers = {};
  if (dataRequest.useGlobalHeaders) {
    const globalHeaders = savedConnection.getHeaders(savedConnection);
    for (const opt of globalHeaders) {
      headers = Object.assign(opt, headers);
    }

    if (dataRequest.headers) {
      headers = Object.assign(dataRequest.headers, headers);
    }
  }

  options.headers = headers;

  if (dataRequest.body && dataRequest.method !== "GET") {
    options.body = dataRequest.body;
    options.headers["Content-Type"] = "application/json";
  }

  if (pagination) {
    if ((options.url.indexOf(`?${items}=`) || options.url.indexOf(`&${items}=`))
      && (options.url.indexOf(`?${offset}=`) || options.url.indexOf(`&${offset}=`))
    ) {
      return sourceExecution.runSourceExecution({ connection: savedConnection, dataRequest, cacheHit: false }, () => {
        return paginateRequests(dataRequest.template, { options, limit, items, offset, paginationField, policyContext });
      });
    }
  }

  return sourceExecution.runSourceExecution({
    connection: savedConnection, dataRequest, cacheHit: false,
  }, async () => {
    const response = await safeRequest(options, policyContext);
    const data = parseSourceResponse(response);
    return pagination ? response : data;
  });
}

async function getQueryDates({ chartId, filters, variables, timezone, dataRequest }) {
  const chart = chartId == null ? null : await db.Chart.findByPk(chartId);
  const range = chart && buildChartRuntimeContext(chart, filters, variables, timezone).effectiveDateRange;
  if (range) {
    return {
      start_date: range.startDate?.format(chart.dateVarsFormat || ""),
      end_date: range.endDate?.format(chart.dateVarsFormat || ""),
    };
  }

  const dates = dataRequest.variables;
  if (!dates?.startDate?.value || !dates?.endDate?.value) return {};
  const asMoment = getMomentObj(timezone);
  const format = dates.dateFormat?.value || "";
  return {
    start_date: asMoment(dates.startDate.value).format(format),
    end_date: asMoment(dates.endDate.value).format(format),
  };
}

async function buildQueryParams(query, context) {
  const { dataRequest, variables } = context;
  const entries = Object.entries(querystring.parse(query));
  const hasDates = entries.some(([, values]) => [values].flat().some((value) => (
    value.includes("{{start_date}}") || value.includes("{{end_date}}")
  )));
  const dates = hasDates ? await getQueryDates(context) : {};
  const params = Object.create(null);

  function render(value, dateValues = {}) {
    return replaceVariablePlaceholders(value, ({ name, placeholder }) => {
      if (name === "start_date" || name === "end_date") {
        if (placeholder === `{{${name}}}`) return dateValues[name] ?? placeholder;
        return placeholder;
      }
      if (!dataRequest.VariableBindings?.length) return placeholder;
      return getReplacementValue(dataRequest, variables, name, convertApiVariableValue);
    });
  }

  for (const [key, values] of entries) {
    const name = render(key);
    for (const value of [values].flat()) {
      if ((value === "{{start_date}}" && !dates.start_date) || (value === "{{end_date}}" && !dates.end_date)) {
        // oxlint-disable-next-line no-continue
        continue;
      }
      const rendered = render(value, dates);
      if (!Object.hasOwn(params, name)) params[name] = rendered;
      else if (Array.isArray(params[name])) params[name].push(rendered);
      else params[name] = [params[name], rendered];
    }
  }

  return params;
}

function appendRoute(base, route) {
  if (!route || route.startsWith("/") || route.startsWith("?")) return base + route;
  return `${base}/${route}`;
}

async function runDataRequest({
  connection,
  dataRequest,
  chartId,
  getCache,
  filters = [],
  timezone = "",
  variables = {},
  auditContext = null,
}) {
  if (getCache) {
    const drCache = await checkAndGetCache(connection.id, dataRequest);
    if (drCache) {
      await completeConnectorAudit(auditContext, {
        cacheHit: true,
        connectionType: "api",
        ...serializeResponsePreview(drCache.responseData),
      });
      return drCache;
    }
  }

  const limit = dataRequest.itemsLimit
    ? parseInt(dataRequest.itemsLimit, 10) : 0;
  const savedConnection = await getSavedConnection(connection);
  const policyContext = buildApiPolicyContext("api_request_run", savedConnection);

  try {
    const baseUrl = savedConnection.getApiUrl(savedConnection);
    const route = dataRequest.route || "";
    const basePath = baseUrl.split("?")[0];
    const baseQuery = baseUrl.slice(basePath.length);
    const template = baseQuery ? appendRoute(baseQuery, route) : route;
    const queryStart = template.indexOf("?");
    const path = queryStart === -1 ? template : template.slice(0, queryStart);
    const { processedRoute, processedHeaders, processedBody } = applyApiVariables(dataRequest, variables, path);
    const url = appendRoute(basePath, processedRoute);
    const queryParams = await buildQueryParams(queryStart === -1 ? "" : template.slice(queryStart + 1), {
      dataRequest, chartId, filters, variables, timezone,
    });

    const options = {
      url,
      method: dataRequest.method || "GET",
      headers: {},
      qs: queryParams,
      resolveWithFullResponse: true,
      simple: false,
    };

    let headers = {};
    if (dataRequest.useGlobalHeaders) {
      const globalHeaders = savedConnection.getHeaders(savedConnection);
      for (const opt of globalHeaders) {
        headers = Object.assign(opt, headers);
      }

      if (processedHeaders) {
        headers = Object.assign(processedHeaders, headers);
      }
    }

    options.headers = headers;

    if (processedBody && dataRequest.method !== "GET") {
      options.body = processedBody;
      options.headers["Content-Type"] = "application/json";
    }

    if (savedConnection.authentication && savedConnection.authentication.type === "basic_auth") {
      options.auth = {
        user: savedConnection.authentication.user,
        pass: savedConnection.authentication.pass,
      };
    }

    if (dataRequest.pagination) {
      const paginatedResponse = await sourceExecution.runSourceExecution({
        connection: savedConnection, dataRequest, auditContext, chartId, cacheHit: false,
      }, () => paginateRequests(dataRequest.template, {
        options,
        limit,
        items: dataRequest.items,
        offset: dataRequest.offset,
        paginationField: dataRequest.paginationField,
        policyContext,
      }));

      const dataToCache = {
        dataRequest,
        responseData: {
          data: paginatedResponse,
        },
        connection_id: savedConnection.id,
      };

      await drCacheController.create(dataRequest.id, dataToCache);
      await completeConnectorAudit(auditContext, {
        cacheHit: false,
        connectionType: "api",
        paginated: true,
        ...serializeResponsePreview(dataToCache.responseData),
      });

      return dataToCache;
    }

    const { response, data } = await sourceExecution.runSourceExecution({
      connection: savedConnection, dataRequest, auditContext, chartId, cacheHit: false,
    }, async () => {
      const fetchedResponse = await safeRequest(options, policyContext);
      return { response: fetchedResponse, data: parseSourceResponse(fetchedResponse) };
    });

    const responseData = determineType(data) === "object" && !isArrayPresent(data) ? [data] : data;
    const dataToCache = {
      dataRequest,
      responseData: { data: responseData },
      connection_id: savedConnection.id,
    };

    await drCacheController.create(dataRequest.id, dataToCache);
    await completeConnectorAudit(auditContext, {
      cacheHit: false,
      connectionType: "api",
      statusCode: response.statusCode,
      bodySnippet: sanitizeSnippet(response.body),
      ...serializeResponsePreview(dataToCache.responseData),
    });

    return dataToCache;
  } catch (error) {
    await failConnectorAudit(auditContext, error, error.auditStage || "connection", {
      cacheHit: false,
      connectionType: "api",
      statusCode: error?.statusCode || (typeof error === "number" ? error : null),
      responseSnippet: sanitizeSnippet(error?.body || error?.error || error?.message || error),
    });
    throw error;
  }
}

async function getBuilderMetadata({ connection, options = {} }) {
  const savedConnection = await getSavedConnection(connection);
  const { includeSensitive = false } = options;
  let globalHeaders = savedConnection.getHeaders(savedConnection);

  if (!Array.isArray(globalHeaders)) {
    try {
      globalHeaders = JSON.parse(globalHeaders);
    } catch {
      globalHeaders = [];
    }
  }

  return {
    host: savedConnection.getApiUrl(savedConnection),
    globalHeaders: globalHeaders.map((header) => {
      const key = Object.keys(header || {})[0];
      const value = key ? header[key] : "";
      let serializedValue = value;
      if (!includeSensitive) {
        serializedValue = value ? "Hidden" : "";
      }
      return {
        key: key || "",
        value: serializedValue,
      };
    }),
    hasGlobalHeaders: globalHeaders.length > 0,
  };
}

module.exports = {
  applyVariables({ dataRequest, variables }) {
    return applyApiVariables(dataRequest, variables);
  },
  buildApiPolicyContext,
  getApiTestOptions,
  getBuilderMetadata,
  previewDataRequest,
  runDataRequest,
  testApi,
  testConnection,
  testUnsavedConnection,
};
