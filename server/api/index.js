const team = require("./TeamRoute");
const user = require("./UserRoute");
const project = require("./ProjectRoute");
const reportTheme = require("./ReportThemeRoute");
const connection = require("./ConnectionRoute");
const chart = require("./ChartRoute");
const chartCreation = require("./ChartCreationRoute");
const savedQuery = require("./SavedQueryRoute");
const dataRequest = require("./DataRequestRoute");
const dataset = require("./DatasetRoute");
const template = require("./TemplateRoute");
const chartTemplate = require("./ChartTemplateRoute");
const google = require("./GoogleRoute");
const update = require("./UpdateRoute");
const integration = require("./IntegrationRoute");
const ai = require("./AiRoute");
const updateRun = require("./UpdateRunRoute");
const observation = require("./ObservationRoute");
const platform = require("./PlatformSettingsRoute");
const dataApi = require("./DataApiRoute");
const chartImage = require("./ChartImageRoute");
//const mcp = require("./McpRoute");
//const mcpOAuth = require("./McpOAuthRoute");

module.exports = {
  team,
  user,
  project,
  reportTheme,
  connection,
  chart,
  chartCreation,
  savedQuery,
  dataRequest,
  dataset,
  template,
  chartTemplate,
  google,
  update,
  updateRun,
  integration,
  ai,
  observation,
  platform,
  dataApi,
  chartImage,
  //mcp,
  //mcpOAuth,
};
