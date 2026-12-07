function hasProvidedValue(value) {
  return value !== null && value !== undefined && value !== "";
}

function* findVariablePlaceholders(value) {
  let offset = 0;

  while (offset < value.length) {
    const start = value.indexOf("{{", offset);
    if (start === -1) return;
    const end = value.indexOf("}", start + 2);
    if (end === -1) return;

    if (end > start + 2 && value[end + 1] === "}") {
      yield {
        placeholder: value.slice(start, end + 2),
        name: value.slice(start + 2, end).trim(),
        index: start,
      };
      offset = end + 2;
    } else {
      offset = end + 1;
    }
  }
}

function replaceVariablePlaceholders(value, replace, includeQuotes = false) {
  if (!value || typeof value !== "string") return value;

  let result = "";
  let offset = 0;
  for (const match of findVariablePlaceholders(value)) {
    const start = match.index;
    const end = start + match.placeholder.length;
    const before = value[start - 1];
    const quoted = includeQuotes && start > offset && (before === "'" || before === "\"") && before === value[end];
    result += value.slice(offset, quoted ? start - 1 : start);
    result += replace(match, quoted ? before : "");
    offset = quoted ? end + 1 : end;
  }

  return result + value.slice(offset);
}

function getVariableBinding(dataRequest, variableName) {
  return dataRequest.VariableBindings.find((item) => item.name === variableName);
}

function getReplacementValue(dataRequest, variables, variableName, convertValue) {
  const binding = getVariableBinding(dataRequest, variableName);
  const runtimeValue = variables[variableName];
  const hasRuntimeValue = hasProvidedValue(runtimeValue);
  const hasDefaultValue = hasProvidedValue(binding?.default_value);

  if (hasRuntimeValue) {
    return convertValue(runtimeValue, binding, "runtime");
  }

  if (hasDefaultValue && binding) {
    return convertValue(binding.default_value, binding, "default");
  }

  if (binding?.required) {
    throw new Error(`Required variable '${variableName}' has no value provided and no default value`);
  }

  return "";
}

function processVariablesInString({
  value,
  dataRequest,
  variables = {},
  convertValue,
  skipVariables = [],
}) {
  return replaceVariablePlaceholders(value, ({ name, placeholder }) => {
    if (skipVariables.includes(name)) return placeholder;
    return getReplacementValue(dataRequest, variables, name, convertValue);
  });
}

function cloneDataRequestForVariables(originalDataRequest) {
  if (!originalDataRequest.dataValues) {
    return originalDataRequest;
  }

  const plainDataRequest = originalDataRequest.toJSON
    ? originalDataRequest.toJSON()
    : originalDataRequest.dataValues;

  plainDataRequest.VariableBindings = originalDataRequest.VariableBindings;
  plainDataRequest.Connection = originalDataRequest.Connection;

  return plainDataRequest;
}

module.exports = {
  cloneDataRequestForVariables,
  findVariablePlaceholders,
  getReplacementValue,
  getVariableBinding,
  hasProvidedValue,
  replaceVariablePlaceholders,
  processVariablesInString,
};
