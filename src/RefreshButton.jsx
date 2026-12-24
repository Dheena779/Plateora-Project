import React from "react";
import { RefreshCw } from "lucide-react";
import "./refresh-button.css";

export default function RefreshButton({ label, loading = false, ...props }) {
  return (
    <button {...props} type="button" className="button secondary refresh-button" aria-label={label} title={label}>
      <RefreshCw size={16} aria-hidden="true" className={loading ? "spin" : undefined} />
      <span className="refresh-button-label" aria-hidden="true">{label}</span>
    </button>
  );
}
