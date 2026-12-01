import React from "react";
import { Button } from "@heroui/react";

import BrandLogo from "./BrandLogo";
import { SITE_HOST } from "../config/settings";

function SimpleNavbar() {

  return (
    <header className="z-50 border-b border-divider bg-surface">
      <div className="flex items-center justify-between px-4 py-3">
        <a href={`${SITE_HOST}`}>
          <BrandLogo />
        </a>
        <nav className="flex items-center gap-2" aria-label="Account">
          <Button
            size="sm"
            variant="ghost"
            className="text-foreground!"
            render={(props) => <a {...props} href="/login" />}
          >
            Login
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="text-foreground!"
            render={(props) => <a {...props} href="/signup" />}
          >
            Sign Up
          </Button>
        </nav>
      </div>
    </header>
  );
}

export default SimpleNavbar;
