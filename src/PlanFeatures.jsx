import React from "react";
import {FEATURE_REGISTRY, hasPlanFeature, planName} from "../server/plan-features.mjs";

export default function PlanFeatures({license,user}) {
  const included = FEATURE_REGISTRY.filter(feature=>hasPlanFeature(user,feature.id)).length;
  return <section className="admin-panel" aria-label="Licence plan features">
    <h2>Plan coverage · {license?.planName || planName(license?.plan) || "Unassigned"}</h2>
    <p className="inline-note">{included} of {FEATURE_REGISTRY.length} licensed features are available. Staff roles control individual access.</p>
  </section>;
}
