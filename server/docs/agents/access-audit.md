# Investigate access to Chartbrew data

Find the server-generated request ID in the X-Request-Id response header. If Apache fronts the API, add `%{X-Request-Id}o` to the API virtual host's access log format to record that same ID. Validate the Apache configuration before reloading it. This application change does not edit the proxy.

## MCP and data API

Search UpdateRun for triggerType `mcp` or `data_api`, a team and a bounded time range. Read the run status, apiKeyId, resource IDs, and JSON summary. For OAuth access, use summary.oauthGrantId. The following example uses MySQL.

```sql
SELECT id, startedAt, triggerType, teamId, apiKeyId, status, summary
FROM UpdateRun
WHERE teamId = 42
  AND triggerType IN ('mcp', 'data_api')
  AND startedAt >= '2026-12-01' AND startedAt < '2026-12-02'
ORDER BY startedAt, id;
```

Requested IDs are caller input. Successful tool results identify the authorized team and record result details according to the tool. Search summaries count returned resources and record up to ten IDs of each type. An incomplete list has an explicit marker. A source schema response can contain resource names without Chartbrew IDs. In that case the summary records the connection and number of resources. An object-shaped dataset can have no defined row count. A null count means unknown. A 304 response returns no body.

An MCP call can also produce an internal data API run. Join the two records by request ID before counting external requests. A successful run means the application prepared a result. Use the HTTP record to check whether the server finished sending its response. These records cannot establish what the client displayed.

## Server events

Collect the API processes' standard output and standard error. Keep all workers in the same log search. Access to these logs should be limited to operators.

- `security_http_request` records the route template, method, known actor, available resource IDs, status and response completion. Coverage includes charts, dashboards, exports, connection tests, dataset requests, sharing, invitations, role changes, API keys and OAuth. Anonymous requests can have no actor. For OAuth consent, use the action field to distinguish grant from refusal. HTTP success alone does not prove data access.
- `ai_tool_access` records the actor, tool, team and available target IDs. Row counts refer to rows the tool returned to the orchestrator. The user's final chat response can contain a subset. Some tools return configuration or provider-specific objects that have no common row count.
- `outbound_security_policy` records individual policy events. Use the request ID to connect a block to its HTTP request. Background work outside a request can have no request ID.
- `repeated_outbound_block` is a warning after the third metadata or private-network block for a team in ten minutes on one API process. When no team ID is available, the warning uses the authenticated user. Forward this event to the operator alert channel. For detection across workers, aggregate the individual block events by team or authenticated user in the log system. Three requests is the initial threshold.

The new summaries exclude query text, source rows, field values, bearer tokens and URL query strings. Restrict retention through the existing UpdateRun cleanup policy and the server log rotation policy. Existing records keep their original level of detail.

## Local verification

From the server directory, run the following with Docker available for the isolated integration database.

```sh
npm run test:pure -- tests/unit/securityRequestAudit.test.js
npm run test:database -- tests/integration/mcpServer.test.js tests/integration/dataApiRoute.test.js tests/integration/mcpOAuth.test.js
```
