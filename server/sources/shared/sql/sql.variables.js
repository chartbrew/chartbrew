const {
  getReplacementValue,
  replaceVariablePlaceholders,
} = require("../variables/stringVariables");

function escapeSqlString(value, isAlreadyQuoted, options = {}) {
  const stringValue = String(value);
  const escapedValue = (options.escapeBackslash ? stringValue.replace(/\\/g, "\\\\") : stringValue)
    .replace(/'/g, "''");

  return isAlreadyQuoted
    ? escapedValue.replace(/"/g, "\"\"")
    : `'${escapedValue}'`;
}

function formatSqlVariableValue(value, binding, isAlreadyQuoted, options = {}) {
  switch (binding?.type) {
    case "number":
      return Number.isFinite(Number(value)) ? String(value) : "0";
    case "boolean":
      return (value === "true" || value === true) ? "TRUE" : "FALSE";
    case "date":
    case "string":
    default:
      return escapeSqlString(value, isAlreadyQuoted, options);
  }
}

function applySqlVariables(dataRequest, variables = {}, options = {}) {
  const { query, VariableBindings } = dataRequest;
  if (!query || !VariableBindings?.length) return { dataRequest, processedQuery: query };

  const processedQuery = replaceVariablePlaceholders(query, ({ name }, quote) => {
    const formatted = getReplacementValue(dataRequest, variables, name, (value, binding) => (
      formatSqlVariableValue(value, binding, Boolean(quote), options)
    ));
    return quote + formatted + quote;
  }, true);

  return { dataRequest, processedQuery };
}

module.exports = {
  applyMysqlOrPostgresVariables: applySqlVariables,
  applySqlVariables,
};
