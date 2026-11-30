import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { SignedXml } from "xml-crypto";

const issuer = "https://login.example.test/saml";
const assertionNs = "urn:oasis:names:tc:SAML:2.0:assertion";
const protocolNs = "urn:oasis:names:tc:SAML:2.0:protocol";
const canonical = "http://www.w3.org/2001/10/xml-exc-c14n#";

function sign(xml, tag, privateKey) {
  const path = `/*[local-name()='${tag}']`;
  const signature = new SignedXml({
    privateKey, signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: canonical,
  });
  signature.addReference({
    xpath: path, transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", canonical],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  signature.computeSignature(xml, { location: { reference: `${path}/*[local-name()='Issuer']`, action: "after" } });
  return signature.getSignedXml();
}

export function samlIdentityProvider() {
  const directory = mkdtempSync(join(tmpdir(), "cb-saml-"));
  const key = join(directory, "key.pem");
  let cert;
  let privateKey;
  try {
    cert = execFileSync("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-x509", "-days", "1",
      "-subj", "/CN=chartbrew-test", "-keyout", key], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    privateKey = readFileSync(key, "utf8");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const metadata = `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${issuer}"><IDPSSODescriptor>`
    + `<KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${cert.replace(/-----(BEGIN|END) CERTIFICATE-----|\s/g, "")}</X509Certificate></X509Data></KeyInfo></KeyDescriptor><SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${issuer}"/></IDPSSODescriptor></EntityDescriptor>`;
  function response(requestId, callbackUrl, entityId) {
    const now = new Date().toISOString();
    const end = new Date(Date.now() + 300000).toISOString();
    const header = ` ID="_${randomUUID()}" Version="2.0" IssueInstant="${now}"`;
    const assertion = `<Assertion xmlns="${assertionNs}"${header}><Issuer>${issuer}</Issuer>`
      + `<Subject><NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">employee</NameID>`
      + `<SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><SubjectConfirmationData Recipient="${callbackUrl}" InResponseTo="${requestId}" NotOnOrAfter="${end}"/></SubjectConfirmation></Subject>`
      + `<Conditions NotOnOrAfter="${end}"><AudienceRestriction><Audience>${entityId}</Audience></AudienceRestriction></Conditions>`
      + `<AuthnStatement AuthnInstant="${now}" SessionNotOnOrAfter="${end}"/></Assertion>`;
    const message = `<Response xmlns="${protocolNs}" ID="_${randomUUID()}" Version="2.0" IssueInstant="${now}" InResponseTo="${requestId}" Destination="${callbackUrl}"><Issuer xmlns="${assertionNs}">${issuer}</Issuer><Status><StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></Status>${sign(assertion, "Assertion", privateKey)}</Response>`;
    return Buffer.from(sign(message, "Response", privateKey)).toString("base64");
  }
  return { metadata, response };
}
