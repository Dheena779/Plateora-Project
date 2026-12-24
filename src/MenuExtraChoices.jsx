import React from "react";
import { money } from "./ui.jsx";

export default function MenuExtraChoices({ extras, selected, onChange, disabled = false }) {
  return <fieldset className="menu-filter-choices menu-extra-choices">
    <legend>Extra (optional)</legend>
    {extras.map(extra => <label key={extra.id}>
      <input type="checkbox" checked={selected.includes(extra.id)} disabled={disabled}
        onChange={event => onChange(event.target.checked
          ? [...selected, extra.id]
          : selected.filter(id => id !== extra.id))}/>
      {extra.name} · {extra.pricePaise ? "+" + money(extra.pricePaise) : "Free"}
    </label>)}
  </fieldset>;
}
