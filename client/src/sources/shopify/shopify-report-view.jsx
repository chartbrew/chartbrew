import React from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { MemoryRouter, Route, Routes } from "react-router";
import { HelmetProvider } from "react-helmet-async";

import Report from "../../containers/PublicDashboard/Report";
import { ThemeProvider } from "../../modules/ThemeContext";
import reducer from "../../reducers";
import "../../input.css";
import "../../index.css";

const store = configureStore({ reducer, devTools: false });
const projectId = Number(window.location.hash.slice(1));

createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HelmetProvider>
      <ThemeProvider>
        <MemoryRouter initialEntries={[`/report/${projectId}`]}>
          <Routes>
            <Route path="/report/:brewName" element={<Report shopify />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </HelmetProvider>
  </Provider>
);
