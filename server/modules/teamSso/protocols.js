const { SAML, generateServiceProviderMetadata } = require("@node-saml/node-saml");
const { DOMParser } = require("@xmldom/xmldom");
const allowPrivateProvider = require("./trustedOrigins");
const safeRequest = require("../safeRequest");
const store = require("./transactions");

const metadataNs = "urn:oasis:names:tc:SAML:2.0:metadata";
const assertionNs = "urn:oasis:names:tc:SAML:2.0:assertion";
const persistent = "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";

function xml(value) {
  if (typeof value !== "string" || value.length > 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(value)) {
    throw new Error("Invalid XML.");
  }
  return new DOMParser().parseFromString(value, "application/xml");
}

function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("Use an HTTPS provider URL.");
  return url.href;
}

function configure(input) {
  if (input.protocol === "oidc") {
    httpsUrl(input.issuer);
    if (!input.clientId?.trim() || !input.secret?.trim()) throw new Error("Enter the client ID and secret.");
    return { protocol: "oidc", issuer: input.issuer, clientId: input.clientId.trim(), secret: input.secret };
  }
  if (input.protocol !== "saml") throw new Error("Choose OIDC or SAML.");
  const root = xml(input.metadata).documentElement;
  if (root.localName !== "EntityDescriptor" || root.namespaceURI !== metadataNs) throw new Error("Import one identity provider.");
  const providers = root.getElementsByTagNameNS(metadataNs, "IDPSSODescriptor");
  if (providers.length !== 1) throw new Error("Import one identity provider.");
  const services = Array.from(providers[0].getElementsByTagNameNS(metadataNs, "SingleSignOnService"));
  const redirect = services.find((node) => node.getAttribute("Binding") === "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect");
  const keys = Array.from(providers[0].getElementsByTagNameNS(metadataNs, "KeyDescriptor"));
  const certs = keys.filter((key) => !key.getAttribute("use") || key.getAttribute("use") === "signing")
    .flatMap((key) => Array.from(key.getElementsByTagNameNS("http://www.w3.org/2000/09/xmldsig#", "X509Certificate")))
    .map((cert) => cert.textContent.trim());
  const issuer = root.getAttribute("entityID");
  if (!issuer || !redirect || !certs.length) throw new Error("Import metadata with a signing certificate and redirect URL.");
  return { protocol: "saml", issuer, certs, entryPoint: httpsUrl(redirect.getAttribute("Location")), attribute: input.attribute?.trim() };
}

function endpoints(teamId) {
  const origin = process.env.VITE_APP_API_HOST || "http://localhost:4019";
  const base = `${origin.replace(/\/$/, "")}/sso/${teamId}`;
  return { callbackUrl: `${base}/callback`, entityId: `${base}/metadata` };
}

async function providerFetch(issuer, url, options) {
  const response = await safeRequest({
    url: httpsUrl(url), method: options.method, body: options.body?.toString(),
    headers: Object.fromEntries(new Headers(options.headers)), timeout: 10000,
    maximumResponseBytes: 1024 * 1024, followRedirect: false, simple: false, resolveWithFullResponse: true,
  }, { allowPrivateHost: allowPrivateProvider(issuer, url) });
  return new Response(response.body, { status: response.statusCode, headers: response.headers });
}

async function oidcClient(config, transport = providerFetch.bind(null, config.issuer)) {
  const oidc = await import("openid-client");
  const authenticate = (metadata, client, body, headers) => {
    const methods = metadata.token_endpoint_auth_methods_supported || ["client_secret_basic"];
    if (methods.includes("client_secret_basic")) return oidc.ClientSecretBasic(config.secret)(metadata, client, body, headers);
    if (methods.includes("client_secret_post")) return oidc.ClientSecretPost(config.secret)(metadata, client, body, headers);
    throw new Error("Configure the provider to accept a client secret.");
  };
  const client = await oidc.discovery(new URL(config.issuer), config.clientId, config.secret, authenticate, {
    [oidc.customFetch]: transport,
  });
  oidc.enableNonRepudiationChecks(client);
  return { oidc, client };
}

function samlClient(config, flow) {
  const { callbackUrl, entityId } = endpoints(flow.teamId);
  const key = (id) => `saml:${flow.teamId}:${id}`;
  return new SAML({
    issuer: entityId, audience: entityId, callbackUrl, idpIssuer: config.issuer,
    entryPoint: config.entryPoint, idpCert: config.certs,
    wantAssertionsSigned: true, wantAuthnResponseSigned: true, validateInResponseTo: "always",
    rejectReplayedAssertions: true, maxAssertionAgeMs: store.lifetime,
    generateUniqueId: () => flow.requestId,
    cacheProvider: {
      async saveAsync(id, value) {
        await store.put(key(id), value);
        return { createdAt: Date.now(), value };
      },
      getAsync: (id) => store.read(key(id), false),
      removeAsync: (id) => store.read(key(id)),
      consumeAsync: (id) => store.read(key(id)),
      async saveIfAbsentAsync(id, value, expires) {
        try {
          await store.put(key(id), value, expires);
          return true;
        } catch (error) {
          if (error.name === "SequelizeUniqueConstraintError") return false;
          throw error;
        }
      },
    },
  });
}

async function start(config, flow, state, transport) {
  if (config.protocol === "saml") return samlClient(config, flow).getAuthorizeUrlAsync(state, {});
  const { oidc, client } = await oidcClient(config, transport);
  return httpsUrl(oidc.buildAuthorizationUrl(client, {
    redirect_uri: endpoints(flow.teamId).callbackUrl, scope: "openid",
    code_challenge_method: "S256", code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
    nonce: flow.nonce, state,
  }).href);
}

async function finish(config, flow, req, state, transport) {
  const { callbackUrl } = endpoints(flow.teamId);
  if (config.protocol === "oidc") {
    const { oidc, client } = await oidcClient(config, transport);
    const url = new URL(callbackUrl);
    url.search = new URL(req.originalUrl, url).search;
    const tokens = await oidc.authorizationCodeGrant(client, url, {
      pkceCodeVerifier: flow.verifier, expectedState: state, expectedNonce: flow.nonce, idTokenExpected: true,
    });
    const claims = tokens.claims();
    return { subject: claims.sub, expires: claims.exp * 1000 };
  }
  const raw = Buffer.from(req.body.SAMLResponse, "base64").toString();
  const root = xml(raw).documentElement;
  const { profile } = await samlClient(config, flow).validatePostResponseAsync(req.body);
  if (!profile || root.getAttribute("Destination") !== callbackUrl || root.getAttribute("InResponseTo") !== flow.requestId) {
    throw new Error("Unexpected SAML response.");
  }
  const assertion = xml(profile.getAssertionXml());
  const confirmations = Array.from(assertion.getElementsByTagNameNS(assertionNs, "SubjectConfirmationData"));
  const valid = confirmations.some((element) => element.parentNode.getAttribute("Method") === "urn:oasis:names:tc:SAML:2.0:cm:bearer"
    && element.getAttribute("Recipient") === callbackUrl && element.getAttribute("InResponseTo") === flow.requestId
    && Date.parse(element.getAttribute("NotOnOrAfter")) > Date.now()
    && (!element.hasAttribute("NotBefore") || Date.parse(element.getAttribute("NotBefore")) <= Date.now()));
  if (!valid || (!config.attribute && profile.nameIDFormat !== persistent)) throw new Error("Invalid subject confirmation.");
  const statement = assertion.getElementsByTagNameNS(assertionNs, "AuthnStatement")[0];
  const deadline = statement?.getAttribute("SessionNotOnOrAfter");
  const subject = config.attribute ? profile.attributes?.[config.attribute] : profile.nameID;
  return { subject, expires: deadline ? Date.parse(deadline) : undefined };
}

function metadata(teamId) {
  const { callbackUrl, entityId } = endpoints(teamId);
  return generateServiceProviderMetadata({ issuer: entityId, callbackUrl, wantAssertionsSigned: true, identifierFormat: persistent });
}

module.exports = { metadata, configure, endpoints, start, finish };
