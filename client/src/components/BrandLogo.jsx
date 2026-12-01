import React from "react";
import PropTypes from "prop-types";

import mark from "../assets/habitadata.svg";

function BrandLogo({ compact = false, size = 32 }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-foreground">
      <img src={mark} width={size} height={size} alt={compact ? "HabitaData" : ""} className="shrink-0" />
      {!compact && <span className="font-semibold tracking-tight">HabitaData</span>}
    </span>
  );
}

BrandLogo.propTypes = {
  compact: PropTypes.bool,
  size: PropTypes.number,
};

export default BrandLogo;
