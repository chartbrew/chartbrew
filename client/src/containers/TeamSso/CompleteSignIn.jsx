import React, { useEffect, useRef, useState } from "react";
import { Button, Input, Label, TextField } from "@heroui/react";
import cookie from "react-cookies";
import { tokenKey } from "../../modules/auth";
import OrganizationLogo from "./OrganizationLogo";
import useOrganization from "./useOrganization";
import { request } from "./api";

export default function CompleteSignIn() {
  const org = useOrganization("", sessionStorage.getItem("cbSsoTeam"));
  const [link, setLink] = useState(false);
  const [error, setError] = useState("");
  const started = useRef(false);

  async function complete(credentials = {}) {
    try {
      if (window.location.hash === "#sso-error") throw new Error("The provider could not complete sign-in. Try again or contact your team owner.");
      const ticket = new URLSearchParams(window.location.hash.slice(1)).get("sso");
      const proof = sessionStorage.getItem("cbSsoProof");
      if (!ticket || !proof) throw new Error("Sign-in expired. Open your team sign-in link again.");
      const result = await request("/exchange", "POST", { ticket, proof, ...credentials });
      if (result.link) {
        setLink(true);
        return;
      }
      sessionStorage.removeItem("cbSsoProof");
      window.localStorage.setItem("__cb_active_team", sessionStorage.getItem("cbSsoTeam"));
      if (result.token) cookie.save(tokenKey, result.token, { path: "/", sameSite: "lax" });
      window.location.replace(result.tested ? "/settings/team/sso" : result.path);
    } catch (failure) {
      setError(failure.message);
    }
  }

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      complete();
    }
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-6">
      <OrganizationLogo brand={org?.brand} />
      <h1 className="text-3xl font-semibold">{link ? "Link your Chartbrew account" : "Complete sign-in"}</h1>
      {link && (
        <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          complete(Object.fromEntries(new FormData(event.currentTarget)));
        }}>
          {[
            ["email", "Chartbrew email", "email"], ["password", "Chartbrew password", "password"],
            ["otp", "Two-factor code (if enabled)", "text"],
          ].map(([name, label, type]) => (
            <TextField key={name} name={name} type={type} isRequired={name !== "otp"}>
              <Label>{label}</Label>
              <Input variant="secondary" />
            </TextField>
          ))}
          <Button type="submit" variant="primary">Link and sign in</Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {error && <a href="/login">Return to sign-in</a>}
    </main>
  );
}
