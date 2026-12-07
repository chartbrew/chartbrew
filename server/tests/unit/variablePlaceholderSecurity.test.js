import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const { findVariablePlaceholders, processVariablesInString } = require("../../sources/shared/variables/stringVariables");

describe("variable placeholder security", () => {
  it.each([
    "", "plain text", "{{name}}", "{{ name }} {{name}}", "{{{{name}}",
    "{{}} {{valid}}", "{{bad} {{valid}}", "{{unfinished {{still_open",
    "{{a\nb}}", "{{{}}} {{{}}", "{{x}{{y}}", "{{ }}} {{a}}",
  ])("preserves the existing placeholder syntax: %j", (value) => {
    const expected = [...value.matchAll(/\{\{([^}]+)\}\}/g)].map((match) => ({
      placeholder: match[0], name: match[1].trim(), index: match.index,
    }));
    expect([...findVariablePlaceholders(value)]).toEqual(expected);
  });

  it("preserves literal replacement values and skipped variables", () => {
    expect(processVariablesInString({
      value: "{{name}} {{start_date}} {{name}}",
      dataRequest: { VariableBindings: [{ name: "name" }] },
      variables: { name: "$&" },
      convertValue: String,
      skipVariables: ["start_date"],
    })).toBe("$& {{start_date}} $&");
  });

  it("replaces only the placeholders in the original string", () => {
    const result = processVariablesInString({
      value: "{{label}} / {{region}} / {{region}}",
      dataRequest: { VariableBindings: [{ name: "region", default_value: "West" }] },
      variables: { label: "{{region}}" },
      convertValue: String,
    });
    expect(result).toBe("{{region}} / West / West");
  });

  it.each(["sql", "string", "mongodb"])("handles unfinished placeholders in %s without blocking", (processor) => {
    const result = spawnSync(process.execPath, ["-e", `
      const query = "{{".repeat(50000);
      const dataRequest = { query, VariableBindings: [{ name: "name" }] };
      let result;
      if (${JSON.stringify(processor)} === "sql") {
        result = require("./sources/shared/sql/sql.variables").applySqlVariables(dataRequest).processedQuery;
      } else if (${JSON.stringify(processor)} === "mongodb") {
        result = require("./sources/plugins/mongodb/mongodb.protocol").applyVariables({ dataRequest }).processedQuery;
      } else {
        result = require("./sources/shared/variables/stringVariables").processVariablesInString({
          value: query, dataRequest, convertValue: String,
        });
      }
      require("node:assert/strict").equal(result, query);
    `], { cwd: process.cwd(), encoding: "utf8", timeout: 2000 });

    expect(result.error).toBeUndefined();
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
  });
});
