import React from "react";
import {
  CheckCircle2,
  LockKeyhole,
  ShieldCheck,
  ArrowUpRight,
} from "lucide-react";
import { FEATURE_REGISTRY, hasPlanFeature, planName, isBusinessSupervisor } from "../server/plan-features.mjs";
import { permitted } from "./OperationalViews.jsx";
import { Panel } from "./WorkspaceKit.jsx";
const views = {
  billing:"pos", tables:"tables", kitchen:"kitchen", menu:"menu", inventory:"inventory",
  purchases:"purchases", cooking:"cooking", expenses:"finance", reports:"reports", analytics:"dashboard",
  staff_activity:"reports", attendance:"team", tasks:"tasks", staff:"rights", integrations:"delivery",
  head_office:"head-office", multiple_outlets:"settings", settings:"settings", loyalty:"customers",
};
const roleModule = {
  analytics:"reports",staff_activity:"reports",consolidated_reports:"reports",cooking:"inventory",
  multiple_outlets:"settings",loyalty:"billing",counter_service:"billing",
};
export function OwnerFeatureGate({ data, label, onNavigate }) {
  const plan = data.user.planAccess?.plan || data.license?.plan || "Unassigned";
  return (
    <section className="wx-page">
      <div className="wx-page-heading">
        <div>
          <span className="wx-eyebrow">RESTAURANT FEATURE ACCESS</span>
          <h1>{label}</h1>
          <p>
            Your current restaurant licence does not include access to this feature.
          </p>
        </div>
      </div>
      <Panel
        title="Restaurant licence"
        subtitle={`Current restaurant plan: ${(data.license?.planName || planName(plan))}`}
      >
        <div className="wx-project-body">
          <p>Contact your application administrator to upgrade, renew or reactivate your licence.</p>
          <div className="wx-actions">
            {isBusinessSupervisor(data.user) && <button className="button primary" onClick={() => onNavigate("features")}>
              View all features & access
            </button>}
            <button className="button secondary" onClick={() => onNavigate("dashboard")}>Back to dashboard</button>
          </div>
        </div>
      </Panel>
    </section>
  );
}
export default function OwnerFeatureAccess({ data, onNavigate }) {
  const plan = data.user.planAccess?.plan || data.license?.plan || "Unassigned",
    status = data.license?.effectiveStatus || "Not available",
    expiry = data.license?.validUntil;
  return (
    <section className="wx-page wx-feature-access">
      <div className="wx-page-heading">
        <div>
          <span className="wx-eyebrow">YOUR RESTAURANT WORKSPACE</span>
          <h1>Features & licence access</h1>
          <p>See everything built into Plateora and what this account can use.</p>
        </div>
        <ShieldCheck size={28} />
      </div>
      <Panel
        title={`${data.outlet.name} · ${(data.license?.planName || planName(plan))}`}
        subtitle={`Licence ${status}${expiry ? " · Valid through " + expiry : ""}`}
      >
        <div className="wx-project-body">
          <p>
            <strong>Account role: {data.user.role === 'owner' ? 'Restaurant owner' : 'Manager'}.</strong>{' '}
            {data.user.role === 'owner' ? 'You administer the restaurant and employee logins.' : 'Use your granted pages and assign the permissions you hold to staff at your outlets.'}
          </p>
          {data.license && !data.license.writeAllowed && (
            <p className="wx-insight-note">
              This licence currently blocks business changes. The application
              administrator must renew or reactivate it; changing employee
              permissions will not restore write access.
            </p>
          )}
          <p>
            {FEATURE_REGISTRY.filter(feature=>hasPlanFeature(data.user,feature.id)).length} of {FEATURE_REGISTRY.length} licensed features are available. Staff roles control who can use them.
          </p>
        </div>
      </Panel>
      <div className="wx-feature-grid">
        {FEATURE_REGISTRY.map(({id, name, description}) => {
          const view=views[id], included=hasPlanFeature(data.user,id);
          const roleAllowed=permitted(data.user,roleModule[id]||id);
          return (
            <article
              key={id}
              className={`wx-feature-card ${included ? "included" : "locked"}`}
            >
              <div className="wx-feature-heading">
                {included ? (
                  <CheckCircle2 size={19} />
                ) : (
                  <LockKeyhole size={19} />
                )}
                <h2>{name}</h2>
              </div>
              <p>{description}</p>
              <div className="wx-feature-bottom">
                <span className="wx-tag">
                  {included ? roleAllowed ? 'Included' : 'Access required' : 'Licence required'}
                </span>
                {view && included && roleAllowed && <button className="text-button" onClick={()=>onNavigate(view)}>
                  Open <ArrowUpRight size={13} />
                </button>}
              </div>
            </article>
          );
        })}
      </div>
      <p className="wx-footnote">
        An included integration still requires its provider setup. A plan does
        not connect external delivery services automatically.
      </p>
    </section>
  );
}
