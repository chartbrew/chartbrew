const path = require("path");
const React = require("react");
const nodemailer = require("nodemailer");
const { render } = require("@react-email/render");
const createJiti = require("jiti");

const settings = require("../settings");
const jiti = createJiti(__filename, { jsx: true, interopDefault: true });
const emailTemplatePaths = {
  forgotPassword: path.join(__dirname, "../email-templates/emails/forgot-password.tsx"),
  emailUpdate: path.join(__dirname, "../email-templates/emails/email-update.tsx"),
  chartAlert: path.join(__dirname, "../email-templates/emails/chart-alert.tsx"),
  dashboardSnapshot: path.join(__dirname, "../email-templates/emails/dashboard-snapshot.tsx"),
  observationSummary: path.join(__dirname, "../email-templates/emails/observation-summary.tsx"),
};

// setup nodemailer
// In tests we don't want to connect to a real SMTP server.
// jsonTransport stores the email payload in-memory and resolves immediately.
const transportConfig = process.env.NODE_ENV === "test"
  ? { jsonTransport: true }
  : settings.mailSettings;

const nodemail = nodemailer.createTransport(transportConfig);
const emailComponentCache = {};

function getEmailComponent(templateName) {
  if (!emailComponentCache[templateName]) {
    const templateModule = jiti(emailTemplatePaths[templateName]);
    emailComponentCache[templateName] = templateModule.default || templateModule;
  }

  return emailComponentCache[templateName];
}

async function renderEmailTemplate(templateName, props) {
  const EmailComponent = getEmailComponent(templateName);

  return render(React.createElement(EmailComponent, {
    ...props,
    supportEmail: settings.adminMail,
  }));
}

function formatChartAlertItem(item) {
  if (typeof item === "string") return item;
  const series = item.seriesLabel ? `${item.seriesLabel} — ` : "";
  return `${series}${item.label}: ${item.value}`;
}

module.exports.sendInvite = (invite, admin, teamName) => {
  const inviteUrl = `${settings.client}/invite?team_id=${invite.team_id}&token=${invite.token}`;

  const message = {
    from: settings.adminMail,
    to: invite.email,
    subject: "Chartbrew - Join the team",
    text: `
      Hi there,

      You have been invited to join ${teamName}. Please click the link below to register your account.

      ${inviteUrl}

      - Chartbrew
    `,
    html: `
      <h3>Hi there 👋</h3>

      <p>You have been invited to join ${teamName}. Please click the link below to register your account.</p>

      <p>${inviteUrl}</p>

      - Chartbrew
    `,
  };

  return nodemail.sendMail(message);
};

module.exports.passwordReset = async (data) => {
  const emailHtml = await renderEmailTemplate("forgotPassword", {
    resetUrl: data.resetUrl,
  });

  const message = {
    from: settings.adminMail,
    to: data.email,
    subject: "Chartbrew - Reset your password",
    text: `
      Reset your Chartbrew password

      You can reset your password by clicking the link below:

      ${data.resetUrl}

      Cheers,
      ChartBrew
    `,
    html: emailHtml,
  };

  return nodemail.sendMail(message);
};

module.exports.sendChartAlert = async (data) => {
  const message = {
    from: settings.adminMail,
    bcc: data.recipients,
    subject: `Chartbrew - ${data.chartName} alert`,
  };

  /** TEXT */
  message.text = `Your "${data.chartName}" chart has a new alert`;
  message.text += "\n";
  message.text += `${data.thresholdText}`;
  message.text += "\n";
  for (let i = 0; i < data.alerts.length; i++) {
    message.text += formatChartAlertItem(data.alerts[i]);
    message.text += "\n";
  }
  message.text += `Check your dashboard here: ${data.dashboardUrl}`;
  message.text += "\n";
  message.text += "- Chartbrew";
  const emailHtml = await renderEmailTemplate("chartAlert", {
    chartName: data.chartName,
    thresholdText: data.thresholdText,
    alerts: data.alerts,
    dashboardUrl: data.dashboardUrl,
    snapshotUrl: data.snapshotUrl,
  });

  message.html = emailHtml;

  return nodemail.sendMail(message);
};

module.exports.emailUpdate = async (data) => {
  const emailHtml = await renderEmailTemplate("emailUpdate", {
    updateUrl: data.updateUrl,
  });

  const message = {
    from: settings.adminMail,
    to: data.email,
    subject: "Chartbrew - new email confirmation",
    text: `
      Confirm your new email address

      Open the link below to confirm your new email address. This link expires in 3 hours.

      ${data.updateUrl}

      - Chartbrew
    `,
    html: emailHtml,
  };

  return nodemail.sendMail(message);
};

module.exports.sendDashboardSnapshot = (data) => {
  const message = {
    from: settings.adminMail,
    to: data.recipients,
    subject: `Chartbrew - ${data.projectName} snapshot`,
    attachments: data.attachments || [],
  };

  return new Promise((resolve, reject) => {
    renderEmailTemplate("dashboardSnapshot", {
      projectName: data.projectName,
      dashboardUrl: data.dashboardUrl,
      snapshotUrl: data.snapshotUrl,
    })
      .then((emailHtml) => {
        message.text = `
          New snapshot of ${data.projectName}

          A new dashboard snapshot has been generated.

          View live dashboard: ${data.dashboardUrl}
          ${data.snapshotUrl ? `Snapshot preview: ${data.snapshotUrl}` : ""}

          - Chartbrew
        `;
        message.html = emailHtml;
        return nodemail.sendMail(message);
      })
      .then((result) => resolve(result))
      .catch((error) => reject(error));
  });
};

async function renderObservationDigest(data) {
  const activityUrl = `${settings.client}/activity`;
  return renderEmailTemplate("observationSummary", {
    activityUrl,
    attentionItems: data.attentionItems || [],
    contentMode: data.contentMode || "kpi_review",
    healthItems: data.healthItems || [],
    kpis: data.kpis || [],
    observations: data.observations || [],
    recipientName: data.recipientName,
    scopeName: data.scopeName,
    teamName: data.teamName,
  });
}

module.exports.renderObservationDigest = renderObservationDigest;

module.exports.sendObservationDigest = async (data) => {
  const contentMode = data.contentMode || "kpi_review";
  const observationLines = (data.observations || []).map((item) => (
    `• ${item.title}: ${item.summary}`
  ));
  const kpiLines = (data.kpis || []).map((item) => (
    `• ${item.name} — ${item.comparisonLabel}: ${item.currentValueLabel} from ${item.comparisonValueLabel} (${item.statusLabel}${item.corrected ? ", corrected" : ""})`
  ));
  const attentionLines = (data.attentionItems || []).map((item) => (
    `• Still needs attention: ${item.title}`
  ));
  const healthLines = (data.healthItems || []).map((item) => `• ${item.message}`);
  const emailName = contentMode === "kpi_review" ? "KPI review" : "Changes only";
  const textLines = [
    `Your Chartbrew ${emailName} email for ${data.teamName}`,
    "",
    ...kpiLines,
    ...observationLines,
    ...attentionLines,
    ...healthLines,
    "",
    `Open Chartbrew: ${settings.client}`,
  ];
  const emailHtml = await renderObservationDigest(data);
  return nodemail.sendMail({
    from: settings.adminMail,
    html: emailHtml,
    subject: `Chartbrew ${emailName} — ${data.teamName}`,
    text: textLines.join("\n"),
    to: data.recipient,
  });
};

module.exports.ssoRecovery = (email) => nodemail.sendMail({
  from: settings.adminMail,
  to: email,
  subject: "Your team used single sign-on recovery",
  text: "An owner removed your team's single sign-on connection with a recovery code. Review your team settings.",
});
