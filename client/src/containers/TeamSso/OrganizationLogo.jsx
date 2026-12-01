import React from "react";
import PropTypes from "prop-types";
import { Link } from "react-router";

import cbLogoDark from "../../assets/cb_logo_dark.svg";
import cbLogoLight from "../../assets/cb_logo_light.svg";
import { useTheme } from "../../modules/ThemeContext";

export default function OrganizationLogo({ brand }) {
  const { isDark } = useTheme();
  if (brand) {
    return brand.logo ? (
      <img alt={brand.name} src={brand.logo} className="max-h-16 max-w-48 object-contain" />
    ) : (
      <span className="text-xl font-semibold">{brand.name}</span>
    );
  }
  return (
    <Link to="/">
      <img alt="Chartbrew" className="w-[150px]" src={isDark ? cbLogoDark : cbLogoLight} />
    </Link>
  );
}

OrganizationLogo.propTypes = { brand: PropTypes.shape({ name: PropTypes.string, logo: PropTypes.string }) };
