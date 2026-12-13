import React from "react";
import { createRoot } from "react-dom/client";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { BrowserRouter, Route, Routes } from "react-router";
import ShopifyIntegration from "../../src/containers/Integrations/Integration/ShopifyIntegration";
import Integrations from "../../src/containers/Integrations/Integrations";
import ConnectionWizard from "../../src/containers/Connections/ConnectionWizard";
import { ShopifyAppRoute } from "../../src/sources/shopify/shopify-app";
import ShopifyLink from "../../src/sources/shopify/shopify-link";
import ShopifyTemplateSetup from "../../src/sources/shopify/shopify-template-setup";
import storeReport from "../../../server/sources/plugins/shopify/templates/store-report.json";
import Dataset from "../../src/containers/Dataset/Dataset";
import reducers from "../../src/reducers";
import ProjectBoard from "../../src/containers/ProjectBoard/ProjectBoard";
import ProjectDashboard from "../../src/containers/ProjectDashboard/ProjectDashboard";
import { ThemeProvider } from "../../src/modules/ThemeContext";
import "../../src/input.css";
import "../../src/index.css";
const connection = { id: 101, type: "api", subType: "shopify", name: "Juniper Goods", host: "fixture.myshopify.com", username: "fixture" };
const active = { id: 100, name: "QA team", TeamRoles: [{ user_id: 1, role: "teamOwner" }] };
const team = { active, data: [active] };
const project = { data: [{ id: 123, name: "Store dashboard", team_id: 100 }] };
const user = { data: { id: 1 } };
const connections = { data: [connection] };
const templateProps = { connection, teamId: team.active.id, projects: project.data, templates: [storeReport] };
const store = configureStore({
  reducer: {
    ...reducers,
    connection: () => connections,
    team: () => team,
    user: () => user,
  },
  preloadedState: { project: { ...project, active: {} }, dataset: { teamId: 100, data: [], responses: [] } },
});
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/dashboard" element={<ProjectBoard />}>
            <Route path=":projectId" element={<ProjectDashboard />} />
          </Route>
          <Route path="/connections/101/templates" element={<ShopifyTemplateSetup {...templateProps} />} />
          <Route path="/connections/:connectionId" element={<ConnectionWizard />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route element={<ShopifyAppRoute />}>
            <Route path="/integrations/shopify/:storeId" element={<ShopifyIntegration />} />
            <Route path="/integrations/shopify/link" element={<ShopifyLink />} />
          </Route>
          <Route path="/datasets/:datasetId" element={<Dataset />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  </Provider>
);
