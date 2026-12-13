import { defineConfig, loadEnv } from "vite"
import react from "@vitejs/plugin-react-swc"
import tailwindcss from "@tailwindcss/vite"
import kpiFont from "../shared/visualization/kpiFont.json" with { type: "json" };

export default ({ mode }) => {
  // Load app-level env vars to node-level env vars.
  process.env = { ...process.env, ...loadEnv(mode, `${process.cwd()}/..`) };

  const port = process.env.VITE_APP_CLIENT_PORT || 4018;

  process.env.VITE_APP_VERSION = process.env.npm_package_version;

  return defineConfig({
    build: { rolldownOptions: { input: { main: "index.html", shopifyReport: "shopify-report.html" } } },
    experimental: {
      renderBuiltUrl(filename, { hostId, hostType }) {
        // The Shopify report and its chunks are also served under the App Home path.
        if (hostType !== "html") return { relative: true };
        if (hostId.endsWith("shopify-report.html")) return `./${filename}`;
        return `/${filename}`;
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "kpi-font",
        transformIndexHtml(_html, context) {
          const font = context.filename.endsWith("shopify-report.html")
            ? { tag: "style", children: `@font-face { font-family: "${kpiFont.family}"; src: url("./assets/kpi.woff2") format("woff2"); font-weight: 600; font-display: swap; }` }
            : { tag: "link", attrs: { rel: "stylesheet", href: kpiFont.stylesheet } };
          return [
            { ...font, injectTo: "head" },
            { tag: "style", children: `:root { --kpi-font-family: "${kpiFont.family}", sans-serif; }`, injectTo: "head" },
          ];
        },
      },
    ],
    server: {
      port,
      allowedHosts: [
        "6d3b-58-97-86-85.ngrok-free.app"
      ]
    },
    preview: {
      port,
      host: "0.0.0.0"
    },
  });
};
