import React from "react";
import PropTypes from "prop-types";
import {
  Card, Separator, Link,
} from "@heroui/react";
import { LuGraduationCap } from "react-icons/lu";

import Row from "./Row";

const bannerData = {
  shopify: {
    title: "How to connect Shopify to Chartbrew and build a sales dashboard",
    description: "Follow the screenshots to set up your Shopify app, connect your store and add sales charts.",
    url: import.meta.env.DEV
      ? "http://localhost:3000/blog/how-to-connect-shopify-to-chartbrew"
      : "https://chartbrew.com/blog/how-to-connect-shopify-to-chartbrew",
    info: "4 min read",
  },
  api: {
    title: "Learn how to visualize your API data with Chartbrew",
    description: "Chartbrew can connect to your API data and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/how-to-visualize-simple-analytics-data-with-chartbrew/",
    info: "5 min read",
  },
  mongodb: {
    title: "How to visualize your MongoDB data with Chartbrew",
    description: "Chartbrew can connect to your MongoDB database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/how-to-visualize-your-mongodb-data-with-chartbrew/",
    info: "7 min read",
  },
  postgres: {
    title: "How to visualize your Postgres data with Chartbrew",
    description: "Chartbrew can connect to your Postgres database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/how-to-visualize-postgresql-data-with-chartbrew/",
    info: "5 min read",
  },
  mysql: {
    title: "How to visualize your MySQL data with Chartbrew",
    description: "Chartbrew can connect to your MySQL database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/visualize-mysql-data-with-chartbrew/",
    info: "5 min read",
  },
  firestore: {
    title: "How to visualize your Firestore data with Chartbrew",
    description: "Connect, query, and visualize your Firestore data with Chartbrew. A step-by-step tutorial on how you can start creating your insightful dashboard.",
    url: "https://chartbrew.com/blog/how-to-visualize-your-firestore-data-with-chartbrew/",
    info: "5 min read",
  },
  realtimedb: {
    title: "How to visualize your Realtime Database data with Chartbrew",
    description: "Connect to Firebase Realtime Database to create reports and visualize your data. This tutorial will show you how to connect and create your first chart.",
    url: "https://chartbrew.com/blog/visualize-your-firebase-realtime-database-with-chartbrew/",
    info: "5 min read",
  },
  googleAnalytics: {
    title: "How to visualize your Google Analytics data with Chartbrew",
    description: "Learn how you can power up your Chartbrew dashboards with the Google Analytics integration. Get to know your data with Chartbrew.",
    url: "https://chartbrew.com/blog/integrate-google-analytics-ga4-with-your-chartbrew-dashboards/",
    info: "5 min read",
  },
  strapi: {
    title: "How to visualize your Strapi data with Chartbrew",
    description: "Chartbrew can connect to your Strapi's API to fetch data that can be visualized in a dashboard. You can use the data from your API to create charts and tables that will be updated in real-time.",
    url: "https://chartbrew.com/blog/create-your-strapi-visualization-dashboard-with-chartbrew/",
    info: "5 min read",
  },
  customerio: {
    title: "How to visualize your Customer.io data with Chartbrew",
    description: "Chartbrew can now integrate with Customer.io to get data about customers and visualize it with beautiful charts and live reports.",
    url: "https://chartbrew.com/blog/visualize-and-report-on-customerio-data-with-chartbrew/",
    info: "7 min read",
  },
  timescaledb: {
    title: "How to visualize your TimescaleDB data with Chartbrew",
    description: "Chartbrew can connect to your TimescaleDB database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/connect-and-visualize-timescaledb-data-with-chartbrew/",
    info: "5 min read",
  },
  supabasedb: {
    title: "How to visualize your Supabase data with Chartbrew",
    description: "Chartbrew can connect to your Supabase database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/connect-and-visualize-supabase-database-with-chartbrew/",
    info: "5 min read",
  },
  rdsPostgres: {
    title: "How to connect Amazon RDS Postgres to Chartbrew",
    description: "Chartbrew can connect to your RDS Postgres database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/how-to-connect-and-visualize-amazon-rds-with-chartbrew/",
    info: "5 min read",
  },
  rdsMysql: {
    title: "How to connect Amazon RDS MySQL to Chartbrew",
    description: "Chartbrew can connect to your RDS MySQL database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/how-to-connect-and-visualize-amazon-rds-with-chartbrew/",
    info: "5 min read",
  },
  clickhouse: {
    title: "Visualizing ClickHouse Data with Chartbrew",
    description: "Chartbrew can connect to your ClickHouse database and create charts that tell you more about your data.",
    url: "https://chartbrew.com/blog/visualizing-clickhouse-data-with-chartbrew-a-step-by-step-guide/",
    info: "5 min read",
  },
  mcp: {
    title: "How to connect an MCP server to Chartbrew",
    description: "Connect a remote MCP server, review its tools, and turn approved results into charts and dashboards.",
    url: "https://chartbrew.com/blog/how-to-connect-an-mcp-server-to-chartbrew/",
    info: "5 min read",
  },
}

function HelpBanner(props) {
  const { type, imageUrl } = props;

  if (!bannerData[type]) {
    return null;
  }

  return (
    <Card className="relative max-w-[400px] transition-opacity hover:opacity-90 border border-divider shadow-none">
      <Card.Header>
        <div className="mb-1">
          <img
            src={imageUrl}
            alt=""
            width={60}
            height={60}
            className="size-[60px] rounded-2xl border border-divider object-contain p-2"
          />
        </div>
        <Card.Title>
          <Link
            className="static font-semibold after:absolute after:inset-0"
            href={bannerData[type].url}
            target="_blank"
            rel="noopener"
          >
            {bannerData[type].title}
          </Link>
        </Card.Title>
      </Card.Header>
      <Separator />
      <Card.Content>
        <div className="text-sm">
          {bannerData[type].description}
        </div>
      </Card.Content>
      <Separator />
      <Card.Footer>
        <Row align="center">
          <LuGraduationCap size={20} />
          <div className="w-1" />
          <div className="text-sm text-gray-500">
            {bannerData[type].info}
          </div>
        </Row>
      </Card.Footer>
    </Card>
  );
}

HelpBanner.propTypes = {
  type: PropTypes.string,
  imageUrl: PropTypes.string.isRequired,
};

HelpBanner.defaultProps = {
  type: "api",
};

export default HelpBanner;
