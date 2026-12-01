import React from "react";
import PropTypes from "prop-types";

function CupLoader({ size = 48, label = "Loading" }) {
  return (
    <span className="inline-flex shrink-0" role="status" aria-label={label}>
      <svg className="text-accent motion-safe:animate-spin" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
        <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="3" opacity=".2" />
        <path d="M16 4a12 12 0 0 1 12 12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}

CupLoader.propTypes = {
  size: PropTypes.number,
  label: PropTypes.string,
};

export default CupLoader;
