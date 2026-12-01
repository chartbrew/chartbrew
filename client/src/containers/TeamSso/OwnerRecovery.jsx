import React, { useState } from "react";
import { Button, Input, Label, TextField } from "@heroui/react";
import OrganizationLogo from "./OrganizationLogo";
import useOrganization from "./useOrganization";
import { request } from "./api";

export default function OwnerRecovery() {
  const org = useOrganization();
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const teamId = new URLSearchParams(window.location.search).get("recover");
  async function recover(event) {
    event.preventDefault();
    try {
      const result = await request("/" + teamId + "/recover", "POST", Object.fromEntries(new FormData(event.currentTarget)));
      setDone(true);
      setMessage(result?.warning || "The connection has been removed. You can sign in with your Chartbrew password.");
    } catch (failure) {
      setMessage(failure.message);
    }
  }
  return (
    <main className="mx-auto grid min-h-screen max-w-md content-center gap-4 px-6">
      <OrganizationLogo brand={org?.brand} />
      <h1 className="text-3xl font-semibold">Recover team access</h1>
      {done ? <a href="/login">Sign in</a> : (
        <form className="grid gap-3" onSubmit={recover}>
          <p>This removes your team's SSO connection and permits password access.</p>
          {[
            ["email", "Owner email", "email"], ["password", "Password", "password"],
            ["otp", "Two-factor code (if enabled)", "text"], ["code", "Recovery code", "password"],
          ].map(([name, label, type]) => (
            <TextField key={name} name={name} type={type} isRequired={name !== "otp"}>
              <Label>{label}</Label>
              <Input variant="secondary" />
            </TextField>
          ))}
          <Button type="submit" variant="danger">Remove SSO connection</Button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </main>
  );
}
