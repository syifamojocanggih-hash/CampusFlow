import React from "react";

interface CampusFlowMarkProps {
  className?: string;
}

/** Ikon resmi CampusFlow (tanpa kotak) yang mewarisi warna `currentColor`. */
export const CampusFlowMark: React.FC<CampusFlowMarkProps> = ({ className = "w-7 h-7" }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="76 75 360 360"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path d="M246 408C150 404 92 326 92 194C198 202 246 278 246 408Z" fill="currentColor" />
    <path d="M266 408C362 404 420 326 420 194C314 202 266 278 266 408Z" fill="currentColor" />
    <circle cx="256" cy="150" r="48" fill="currentColor" />
  </svg>
);
