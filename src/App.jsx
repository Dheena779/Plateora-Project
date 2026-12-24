import SupportWorkspaceAccess from './SupportWorkspaceAccess.jsx';
import {readWorkspace, rememberWorkspace, useLiveWorkspace, useWorkspaceRoute} from './workspace-state.js';
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutGrid,
  ShoppingBag,
  ChefHat,
  BookOpen,
  BarChart3,
  Settings,
  ChevronDown,
  LogOut,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Store,
  Circle,
  ArrowUpRight,
  Menu as MenuIcon,
  X,
  Package,
  Truck,
  Users,
  ShieldCheck,
  ListChecks,
  Building2,
  Utensils,
  Wallet,
  Layers,
  Clock3,
  CalendarDays,
  LockKeyhole,
} from "lucide-react";
import Pos from "./Pos.jsx";
import ThemeSwitcher from "./ThemeSwitcher.jsx";
import StyledSelect from "./StyledSelect.jsx";
import SignInDevices from "./SignInDevices.jsx";
import { OrdersView, KitchenView } from "./Operations.jsx";
import { MenuView } from "./AdminViews.jsx";
import { PasswordField, PrintSheet, Spinner, Modal, canPrintCollectionCopies } from "./ui.jsx";
import PlatformAdmin, {PasswordChangeForm} from "./PlatformAdmin.jsx";
import HubSetup from './HubSetup.jsx';
import {hasPlanFeature,isBusinessSupervisor} from '../server/plan-features.mjs';
import {usesCounterPickup} from '../server/service-templates.mjs';
import StaffDashboard from './StaffDashboard.jsx';
import CoreReports from './CoreReports.jsx';
import CoreDashboard from './CoreDashboard.jsx';
import OwnerFeatureAccess,{OwnerFeatureGate} from './OwnerFeatureAccess.jsx';
import RestaurantDashboard from './RestaurantDashboard.jsx';
import OperationsConsole from './OperationsConsole.jsx';
import appPackage from '../package.json';
import SettingsWorkspace from './SettingsWorkspace.jsx';
import useSidebar from './useSidebar.js';
import NotificationCenter from './NotificationCenter.jsx';
import Brand, { clearLogoReloadSection, readLogoReloadSection } from './Brand.jsx';
import {
  TablesView,
  InventoryView,
  PurchasesView,
  TeamView,
  TasksView,
  StaffView,
  permitted,
} from "./OperationalViews.jsx";
import "./operational.css";
import "./business.css";

const Customers = lazy(() => import("./Customers.jsx"));
const TaskWorkspace = lazy(() => import("./TaskWorkspace.jsx"));
const CookingWorkspace = lazy(() => import("./CookingWorkspace.jsx"));
const loadBusinessViews = () => import("./BusinessViews.jsx");
const AnalyticsView = lazy(() => loadBusinessViews().then(module => ({default:module.AnalyticsView})));
const FinanceView = lazy(() => loadBusinessViews().then(module => ({default:module.FinanceView})));
const HeadOfficeView = lazy(() => loadBusinessViews().then(module => ({default:module.HeadOfficeView})));
const DeliveryView = lazy(() => loadBusinessViews().then(module => ({default:module.DeliveryView})));

const nav = [
  ["dashboard", "Dashboard", BarChart3, "reports", "Service"],
  ['operations','Operations console',ListChecks,'billing','Service'],
  ["pos", "Point of sale", LayoutGrid, "billing", "Service"],
  ["tables", "Floor & tables", Utensils, "tables", "Service"],
  ["orders", "Orders", ShoppingBag, "billing", "Service"],
  ["kitchen", "Kitchen display", ChefHat, "kitchen", "Service"],
  ["delivery", "Online orders", Truck, "integrations", "Service"],
  ["menu", "Menu management", BookOpen, "menu", "Management"],
  ["inventory", "Inventory", Package, "inventory", "Management"],
  ["cooking", "Cooking", ChefHat, "inventory", "Management"],
  ["purchases", "Purchases", Layers, "purchases", "Management"],
  ["finance", "Finance", Wallet, "expenses", "Management"],
  ["reports", "Reports & tax", BarChart3, "reports", "Management"],
  ["customers", "Customers", Users, "loyalty", "Management"],
  ["team", "Team & attendance", Users, "attendance", "People"],
  ["my-attendance", "My attendance", Clock3, "attendance", "People"],
  ["tasks", "Tasks & issues", ListChecks, "tasks", "People"],
  ["rights", "Staff Users", ShieldCheck, "staff", "People"],
  ["head-office", "Head office", Building2, "head_office", "Administration"],
  ["settings", "Settings", Settings, "settings", "Administration"],
  ['features','Features & licence',ShieldCheck,'settings','Administration'],
];

function roleLandingPage(user) {
  if (user.role === "chef" && permitted(user, "kitchen")) return "kitchen";
  if (["cashier", "waiter"].includes(user.role) && permitted(user, "billing")) return "pos";
  return "dashboard";
}

let deviceToken;
function signInDeviceToken() {
  if (deviceToken) return deviceToken;
  try { deviceToken = localStorage.getItem("plateora-sign-in-device"); } catch { /* Use a tab identifier. */ }
  if (!/^[\da-f]{64}$/.test(deviceToken || "")) {
    deviceToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem("plateora-sign-in-device", deviceToken); } catch { /* Use a tab identifier. */ }
  }
  return deviceToken;
}

async function request(path, options = {}, csrfToken) {
  let response;
  try {
    response = await fetch(path, {
      method: options.method || "GET",
      credentials: "same-origin",
      signal: options.signal,
      headers: {
        ...(["/api/login", "/api/desktop/initial-password", "/api/hub/account-complete"].includes(path)
          ? {"X-Plateora-Device": signInDeviceToken()} : {}),
        ...(options.supportToken?{'X-MALAR-Support':options.supportToken}:{}),
        ...(options.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
        ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error(
      path === "/api/login"
        ? "Cannot reach this workspace. Reopen Plateora from its web launcher and try again."
        : "Cannot reach the local server. Your draft is kept on this device.",
    );
  }
  if(response.ok&&options.responseType==='blob')return response.blob();
  const data = await response.json().catch(() => {
    if (response.ok) throw new Error("The workspace returned an invalid API response. Refresh Plateora and try again.");
    return {};
  });
  if (!response.ok) {
    const error = new Error(
      data.error || (path === "/api/login" && [502, 503, 504].includes(response.status)
        ? "The workspace server is unavailable. Open Plateora desktop and reopen the workspace in your browser."
        : `Request failed (${response.status}).`),
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

function Login({ onLogin, initialUsername = "", notice }) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onLogin(
        await request("/api/login", {
          method: "POST",
          body: {
            username,
            password,
          },
        }),
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-story">
        <Brand large />
        <div className="login-story-body">
          <span className="login-kicker">Restaurant management software</span>
          <h1>Run Your Restaurant Smarter.</h1>
          <p>Manage orders, kitchen service, inventory, staff, and finance in one workspace.</p>
          <div className="login-illustration" aria-hidden="true">
            <div className="illustration-ticket">
              <div className="illustration-ticket-top">
                <ChefHat size={25} />
                <span>Kitchen ticket</span>
                <b>04</b>
              </div>
              <div className="ticket-rule" />
              <div>
                <span>2 × Paneer tikka</span>
                <span>Table 05</span>
              </div>
              <div>
                <span>1 × Cold coffee</span>
                <CheckCircle2 size={16} />
              </div>
              <div className="ticket-ready">
                <Circle size={7} fill="currentColor" />
                Ready for a great shift
              </div>
            </div>
            <div className="illustration-table">
              <UtensilMark />
              <span>Table 05</span>
              <div className="table-chair chair-a" />
              <div className="table-chair chair-b" />
              <div className="table-chair chair-c" />
              <div className="table-chair chair-d" />
            </div>
          </div>
        </div>
        <footer>© 2026 Plateora</footer>
      </section>
      <section className="login-form-section">
        <div className="login-form-card">
          <span className="small-label">Plateora account access</span>
          <h2>Sign in to Plateora.</h2>
          <p>Master administrators manage restaurant accounts. Restaurant owners and their staff sign in with their own credentials.</p>
          {notice && <p role="status">{notice}</p>}
          {import.meta.env.DEV && (
            <p className="login-development-note">
              Development preview · use <a href="http://127.0.0.1:4173/">Plateora Web</a> for your installed restaurant accounts.
            </p>
          )}
          <form onSubmit={login}>
            <label className="field">
              Username
              <input
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={64}
                type="text"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
            <PasswordField
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
            />
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <button className="button primary login-submit" disabled={busy}>
              {busy ? (
                <Spinner label="Signing in…" />
              ) : (
                <>
                  Sign in
                  <ArrowRight size={18} />
                </>
              )}
            </button>
          </form>
          <p className="login-footnote">
            The Plateora administrator creates licensed owner accounts. Restaurant owners create staff accounts.
          </p>
        </div>
      </section>
    </main>
  );
}
function UtensilMark() {
  return (
    <svg viewBox="0 0 48 48">
      <path d="M16 12v12m-5-12v7q0 5 5 5t5-5v-7M16 24v13M34 12q-8 9-5 16h5m0-16v25" />
    </svg>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [supportSession,setSupportSession]=useState(null);
  const [hubStatus,setHubStatus]=useState(undefined);
  const [outletId, setOutletId] = useState("");
  const [data, setData] = useState(null);
  const [landingView, setLandingView] = useState("dashboard");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(true);
  const [notice, setNotice] = useState(null);
  const [activeOrderId, setActiveOrderId] = useState(null);
  const [printJob, setPrintJob] = useState(null);
  const sidebar=useSidebar();
  const [clock, setClock] = useState(new Date());
  const [loginUsername,setLoginUsername] = useState("");
  const [loginNotice,setLoginNotice] = useState("");
  const [passwordOpen,setPasswordOpen] = useState(false);
  const [signInDevicesOpen, setSignInDevicesOpen] = useState(false);
  const routeScope = supportSession ? `support:${supportSession.support.businessId}` :
    session && session.user.role !== "platform_admin" ? `restaurant:${session.user.id}` : null;
  const [{view, target:workspaceTarget}, setRoute] = useWorkspaceRoute(routeScope, {view:landingView}, {
    pushInitial:Boolean(supportSession),
    onLeave:supportSession ? exitSupport : undefined,
  });
  const settingsInitialSection = view === "settings" ? workspaceTarget?.section : undefined;
  const requestSequence = useRef(0);
  const toastTimer = useRef(null);
  const notify = useCallback((message, type = "success") => {
    clearTimeout(toastTimer.current);
    setNotice({ message, type });
    toastTimer.current = setTimeout(() => setNotice(null), 5500);
  }, []);
  const api = useCallback(
    async (path, options) => {
      try {
        const result = await request(path, {...options,supportToken:supportSession?.supportToken}, session?.csrfToken);
        setConnected(true);
        return result;
      } catch (err) {
        if (err.status === 401) {
          if(supportSession){setSupportSession(null);request('/api/session').then(value=>{setSession(value);setOutletId('');}).catch(()=>setSession(null));}else setSession(null);
          setData(null);
        }
        if (!err.status && err.name !== 'AbortError') setConnected(false);
        throw err;
      }
    },
    [session?.csrfToken,supportSession?.supportToken],
  );

  const acceptSession = useCallback((value, restoring = false) => {
    requestSequence.current++;
    setLoginNotice("");
    const saved = localStorage.getItem(`plateora-outlet:${value.user.id}`);
    const initial =
      value.outlets.find((outlet) => String(outlet.id) === saved)?.id ||
      value.outlets[0]?.id;
    setSession(value);
    setOutletId(String(initial || ""));
    setData(null);
    const reloadScope = `restaurant:${value.user.id}`;
    const requestedView = readLogoReloadSection(reloadScope) || (restoring ? readWorkspace(reloadScope) : null);
    clearLogoReloadSection(reloadScope);
    setLandingView(value.support ? "dashboard" :
      nav.some(([id]) => id === requestedView) ? requestedView : roleLandingPage(value.user));
    setActiveOrderId(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request('/api/hub/status',{signal:controller.signal}).then(setHubStatus).catch(()=>setHubStatus({enabled:false}));
    request("/api/session", { signal: controller.signal })
      .then(value=>acceptSession(value,true))
      .catch((err) => {
        if (err.name !== "AbortError") {
          setSession(null);
          if (err.status !== 401) setError(err.message);
        }
      });
    return () => controller.abort();
  }, [acceptSession]);
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => {
      clearInterval(timer);
      clearTimeout(toastTimer.current);
    };
  }, []);

  const refresh = useCallback(
    async (silent = true) => {
      if (!session || session.user.mustChangePassword || !outletId) return;
      const current = ++requestSequence.current;
      if (!silent) setLoading(true);
      try {
        const result = await api(
          `/api/bootstrap?outletId=${encodeURIComponent(outletId)}`,
        );
        if (current === requestSequence.current) {
          setData(result);
          setSession(previous=>previous ? {...previous,user:result.user,outlets:result.outlets,license:result.license} : previous);
          setError("");
        }
      } catch (err) {
        if (current === requestSequence.current) {
          setError(err.message);
          if(err.status===403) {
            try {
              const fresh=await api('/api/session');
              if(current===requestSequence.current&&!fresh.outlets.some(outlet=>String(outlet.id)===String(outletId))) {
                setData(null);setSession(fresh);setOutletId(String(fresh.outlets[0]?.id||''));setActiveOrderId(null);
              }
            } catch {}
          }
        }
      } finally {
        if (current === requestSequence.current) setLoading(false);
      }
    },
    [api, outletId, session?.user?.id, session?.user?.mustChangePassword],
  );

  useEffect(() => {
    if (session && outletId) {
      setData(null);
      setPrintJob(null);
      setActiveOrderId(
        localStorage.getItem(
          `plateora-active-order:${session.user.id}:${outletId}`,
        ) || null,
      );
      refresh(false);
      localStorage.setItem(`plateora-outlet:${session.user.id}`, outletId);
    }
  }, [outletId, session?.user?.id, session?.csrfToken]);
  const refreshLive=useCallback(()=>{
    window.dispatchEvent(new Event('plateora-data-change'));
    refresh(true);
  },[refresh]);
  const livePath=outletId&&!supportSession?'/api/events?'+new URLSearchParams({outletId}):null;
  useLiveWorkspace(livePath,refreshLive,Boolean(session&&outletId&&!session.user.mustChangePassword));
  useEffect(()=>{
    if(session?.user.role&&session.user.role!=='platform_admin'&&!supportSession)
      rememberWorkspace('restaurant:'+session.user.id,view);
  },[session?.user.id,session?.user.role,supportSession,view]);

  function navigate(next, target = null, options) {
    setRoute(target ? {view:next, target:{view:next,...target}} : {view:next},options);
    sidebar.afterNavigate();
  }
  function openFeaturePage(next){navigate(next,next==='settings'?{section:'license'}:null);}
  function openOrder(order) {
    localStorage.setItem(
      `plateora-active-order:${session.user.id}:${outletId}`,
      String(order.id),
    );
    setActiveOrderId(order.id);
    navigate("pos");
  }
  function clearOrder() {
    localStorage.removeItem(
      `plateora-active-order:${session.user.id}:${outletId}`,
    );
    setActiveOrderId(null);
  }
  function startTableBill(table){
    const key=`plateora-draft:${session.user.id}:${outletId}:new`;let previous={};try{previous=JSON.parse(localStorage.getItem(key)||'{}')||{};}catch{}
    if(previous.pending){notify('Resolve the unconfirmed new-order draft before starting a separate bill.','error');return false;}
    if(previous.items?.length&&!window.confirm('Use the current unsent items for this new separate table bill?'))return false;
    try{localStorage.setItem(key,JSON.stringify({...previous,items:Array.isArray(previous.items)?previous.items:[],orderType:'dine-in',tableId:table.id,newTableBill:true,commandId:crypto.randomUUID(),pending:null}));localStorage.removeItem(`plateora-active-order:${session.user.id}:${outletId}`);}catch{notify('Device draft storage is unavailable. Please try again.','error');return false;}
    setActiveOrderId(null);navigate('pos');return true;
  }
  useEffect(() => {
    const clear = () => setPrintJob(null);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, []);
  const print = useCallback((type, order) => {
    if (type === "kot" && (order.fulfillment === "prepacked" || (!order.ticketId && !order.kitchenTickets?.length))) return;
    if (type === "counter-pack" && !canPrintCollectionCopies(order)) return;
    setPrintJob({ type, order, outlet: data?.outlet });
    window.setTimeout(() => window.print(), 150);
  }, [data?.outlet]);
  async function logout() {
    try {
      await api("/api/logout", { method: "POST", body: {} });
      setSession(null);
      setSignInDevicesOpen(false);
      setData(null);
      setNotice(null);
    } catch (err) {
      notify(err.message, "error");
    }
  }
  if(hubStatus?.enabled&&!hubStatus.activated)return <HubSetup request={request} channel={hubStatus.channel} onActivated={value=>{setHubStatus({...hubStatus,activated:true});acceptSession(value.session);}}/>;
  if (session === undefined || hubStatus===undefined)
    return (
      <main className="boot-screen">
        <Brand large />
        <Spinner label="Opening your workspace…" />
      </main>
    );
  if (!session) return <Login onLogin={acceptSession} initialUsername={loginUsername} notice={loginNotice}/>;
  function passwordChanged() {setLoginUsername(session.user.username);setPasswordOpen(false);setData(null);setSession(null);}
  async function completeInitialPassword(password) {
    try {
      const signedIn = await request("/api/login", {method:"POST",body:{username:session.user.username,password}});
      acceptSession(signedIn);
    } catch {
      setLoginNotice("Your password was saved. Sign in with your new password to continue.");
      passwordChanged();
    }
  }
  if (session.user.mustChangePassword || data?.user?.mustChangePassword) return (
    <main className="platform-password-screen">
      <section>
        <PasswordChangeForm api={api} onChanged={completeInitialPassword} required/>
      </section>
    </main>
  );
  async function exitSupport(){
    if(supportSession){
      const path='/api/platform/restaurants/'+encodeURIComponent(supportSession.support.businessId)+'/support/access';
      try { await api(path,{method:'DELETE'}); }
      catch(err){if(err.status!==401){notify(err.message,'error');return;}}
    }
    setSupportSession(null);
    acceptSession(await request('/api/session'),true);
  }
  if (session.user.role === "platform_admin") return <PlatformAdmin {...{session,api}} onLogout={logout} onPasswordChanged={passwordChanged} onOpenRestaurant={value=>{setSupportSession(value);acceptSession(value);}}/>;

  const currentUser = data?.user || session.user;
  if (!session.outlets.length) return <main className="boot-screen"><Brand large/><h1>No outlet access available</h1><p>Ask the restaurant owner to assign your account to an outlet included in the restaurant’s plan.</p><button className="button secondary" onClick={()=>setPasswordOpen(!passwordOpen)}>Change password</button>{passwordOpen&&<PasswordChangeForm api={api} onChanged={passwordChanged}/>}<button className="button primary" onClick={logout}>Sign out</button></main>;
  const openTableCount = data?.orders?.filter(order => order.status === "open" && order.orderType === "dine-in" && order.tableId).length || 0;
  const kitchenTicketCount = data?.outlet.id === outletId
    ? data.notifications?.filter(item => item.kind === "kitchen").length ?? 0
    : 0;
  const kitchenCountDescription = kitchenTicketCount > 0
    ? kitchenTicketCount + (kitchenTicketCount === 1 ? " kitchen ticket" : " kitchen tickets") + " awaiting completion"
    : undefined;
  const canReviewFeatures = isBusinessSupervisor(currentUser);
  const licenceAllowsPage = (id,module) => id === "features" || id === "dashboard" ||
    hasPlanFeature(currentUser, id === "cooking" ? "cooking" : module);
  const licenceAllowsView = item => licenceAllowsPage(item[0],item[3]);
  const roleNav = nav.filter((item) => item[0] === "customers"
    ? canReviewFeatures
    : (item[0] !== "features" || canReviewFeatures) &&
      (currentUser.role === "owner" || ["dashboard","settings"].includes(item[0]) || permitted(currentUser,item[3])) &&
      (item[0] !== "team" || canReviewFeatures));
  const visibleNav = roleNav.filter(item => currentUser.role === "owner" || licenceAllowsView(item));
  const requestedPage = nav.find(item => item[0] === view);
  const licenceLocked = requestedPage && !licenceAllowsView(requestedPage);
  const pageView = licenceLocked || visibleNav.some(item => item[0] === view) ? view : visibleNav[0]?.[0];
  const currentLabel = nav.find(item => item[0] === pageView)?.[1] || "Workspace";
  const AccountProfile = supportSession ? "div" : "button";
  return (
    <>
      <div className={`app-shell ${sidebar.open ? 'nav-open' : ''} ${sidebar.collapsed ? 'sidebar-collapsed' : ''} ${sidebar.compact ? 'sidebar-compact' : ''}`}>
        <aside id="restaurant-navigation" className="sidebar" aria-hidden={sidebar.hidden} inert={sidebar.hidden}>
          <div className="sidebar-brand">
            <div className="sidebar-brand-lockup">
              <Brand
                reloadScope={`restaurant:${currentUser.id}`}
                section={pageView}
                onRefresh={supportSession ? () => refresh(false) : undefined}
              />
              {!sidebar.compact && <small className="sidebar-brand-tagline">Run Your Restaurant Smarter</small>}
            </div>
            <button
              className="icon-button sidebar-toggle sidebar-header-toggle"
              ref={sidebar.railTrigger}
              aria-label={sidebar.visible?'Close navigation':'Open navigation'}
              aria-expanded={sidebar.visible}
              aria-controls="restaurant-navigation"
              title={sidebar.visible?'Collapse navigation':'Expand navigation'}
              onClick={sidebar.toggle}
            >
              <MenuIcon size={20} />
            </button>
          </div>
          <nav className="main-nav" aria-label="Main navigation">
            {visibleNav.map(([id, label, Icon, module, group], index) => (
              <React.Fragment key={id}>
                {group !== "Service" && (index === 0 || visibleNav[index - 1][4] !== group) && (
                  <div className="nav-group-label">{group}</div>
                )}
                <button
                  key={id}
                  type="button"
                  aria-current={pageView === id ? "page" : undefined}
                  className={`nav-item ${pageView === id ? "active" : ""}`}
                  aria-label={label}
                  aria-description={id === "kitchen" ? kitchenCountDescription : undefined}
                  title={currentUser.role==='owner'&&!licenceAllowsPage(id,module)?`${label} · Not included in your current licence plan`:label}
                  onClick={() => navigate(id)}
                >
                  <Icon size={19} strokeWidth={1.8} />
                  <span>{label}</span>
                  {currentUser.role==='owner'&&!licenceAllowsPage(id,module)&&<LockKeyhole size={12} className="owner-nav-lock" aria-label="Plan restricted"/>}
                  {id === "orders" && openTableCount > 0 && (
                    <span className="nav-count">{openTableCount}</span>
                  )}
                  {id === "kitchen" && kitchenTicketCount > 0 && (
                    <span className="nav-count kitchen-nav-count" title={kitchenCountDescription} aria-hidden="true">{kitchenTicketCount}</span>
                  )}
                  {id === 'inventory' && data?.lowStock > 0 && <span className="nav-count" title={`${data.lowStock} materials at or below minimum`}>{data.lowStock}</span>}
                </button>
              </React.Fragment>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="shift-note">
              <span className="shift-dot" />
              <div>
                <strong>Your local workspace</strong>
                <span>Made for a smooth service</span>
              </div>
            </div>
            <AccountProfile className="profile-button" {...(!supportSession && {
              type:"button", onClick:() => setSignInDevicesOpen(true), "aria-label":"Sign-in devices", title:"Sign-in devices",
            })}>
              <span className="avatar">
                {session.user.name
                  ?.split(" ")
                  .map((value) => value[0])
                  .slice(0, 2)
                  .join("") || "CL"}
              </span>
              <span>
                <strong>{session.user.name}</strong>
                <small>
                  {session.user.role === "owner"
                    ? "Restaurant owner"
                    : session.user.role.charAt(0).toUpperCase() +
                      session.user.role.slice(1)}
                </small>
              </span>
            </AccountProfile>
            <button className="sidebar-signout" type="button" onClick={supportSession?exitSupport:logout} aria-label={supportSession?'Return to operator console':'Sign out'}><LogOut size={18}/><span>{supportSession?'Exit support':'Sign out'}</span></button>
          </div>
        </aside>
        {sidebar.narrow && sidebar.open && (
          <button
            aria-label="Close navigation overlay"
            className="nav-scrim"
            onClick={sidebar.close}
          />
        )}
        <div className="workspace">
          <header className="topbar">
            <div className="topbar-left">
              {sidebar.drawer&&sidebar.hidden&&<button
                className="icon-button sidebar-toggle sidebar-launcher"
                ref={sidebar.trigger}
                aria-label={sidebar.visible?'Close navigation':'Open navigation'}
                aria-expanded={sidebar.visible}
                aria-controls="restaurant-navigation"
                onClick={sidebar.toggle}
              >
                <MenuIcon size={21} />
              </button>}
              <span className="topbar-page-title">{currentLabel}</span>
            </div>
            <div className="topbar-right">
              <span
                className={`connection-status ${connected ? "" : "disconnected"}`}
              >
                <span />
                {connected ? "Local server connected" : "Server disconnected"}
              </span>
              <time className="topbar-date" dateTime={clock.toISOString()} title="India Standard Time">
                <span className="topbar-date-icon" aria-hidden="true"><CalendarDays size={14} /></span>
                <span className="topbar-date-day">{clock.toLocaleDateString("en-IN", {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  timeZone: "Asia/Kolkata",
                })}</span>
                <span className="topbar-date-clock">{clock.toLocaleTimeString("en-IN", {
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: "Asia/Kolkata",
                })}</span>
              </time>
              {data?.outlet.id === outletId && data.notifications && <NotificationCenter
                key={`${currentUser.id}:${outletId}`}
                data={data}
                api={api}
                readOnly={Boolean(supportSession&&supportSession.support.access!=='edit')}
                onRefresh={refresh}
                onNavigate={(destination, item) => navigate(destination,
                  destination === "kitchen" ? {date:item.date} :
                  destination === "inventory" ? {tab:"low-stock"} : ["team","my-attendance"].includes(destination) ? {tab:"leaves"} : null)}
              />}
              <ThemeSwitcher />
              <div className="outlet-control">
                <Store size={17} />
                <StyledSelect label="Select outlet" value={outletId} menuWidth={280} options={session.outlets.map(outlet=>({value:String(outlet.id),label:outlet.name}))} onChange={value=>{setOutletId(value);setActiveOrderId(null);}}/>
              </div>
            </div>
          </header>
          <main
            className={`main-content ${pageView === "pos" ? "pos-content" : ""}`}
          >
            {supportSession&&<SupportWorkspaceAccess support={supportSession.support} api={api} onChange={setSupportSession} onExit={exitSupport}/>}
            {currentUser.role==='owner'&&data?.menu?.length===0&&pageView==='pos'&&<div className="restaurant-setup-banner"><strong>Set up your restaurant</strong><span>Add your restaurant details, dishes, taxes, tables and staff before your first bill.</span><button className="button secondary" onClick={()=>navigate('settings')}>Set up restaurant</button></div>}
            {data?.license && !data.license.writeAllowed && <div className="license-readonly-banner" role="status"><strong>Restaurant licence {data.license.effectiveStatus}.</strong> {data.license.expiryPolicy === "locked" ? "Licensed features are locked." : "Included records are available for review."} Contact the application operator to restore access.</div>}
            {error && (
              <div className="server-error" role="alert">
                <AlertCircle size={17} />
                <span>{error}</span>
                <button className="text-button" onClick={() => refresh(false)}>
                  Retry
                </button>
              </div>
            )}
            {loading && !data ? (
              <div className="view-loading">
                <Spinner label="Loading outlet…" />
              </div>
            ) : !data ? (
              <div className="empty-state">
                <Store size={36} />
                <h2>Let’s connect your workspace</h2>
                <p>The outlet data could not be loaded.</p>
                <button
                  className="button primary"
                  onClick={() => refresh(false)}
                >
                  <RefreshCw size={16} />
                  Try again
                </button>
              </div>
            ) : licenceLocked ? <OwnerFeatureGate data={data} label={currentLabel} onNavigate={openFeaturePage}/> : (
              <Suspense fallback={<div className="view-loading"><Spinner label="Loading page…" /></div>}>
                {pageView === "pos" && (
                  <Pos
                    key={`${session.user.id}:${outletId}:${activeOrderId || "new"}`}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                    activeOrderId={activeOrderId}
                    onOpenOrder={openOrder}
                    onClearOrder={clearOrder}
                    onPrint={print}
                    onViewTables={permitted(currentUser,"tables") ? () => navigate("tables") : undefined}
                  />
                )}
                {pageView === "orders" && (
                  <OrdersView
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                    onOpenOrder={openOrder}
                    onPrint={print}
                  />
                )}
                {pageView === "kitchen" && (
                  <KitchenView
                    initialDate={workspaceTarget?.view === "kitchen" ? workspaceTarget.date : undefined}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                    onPrint={print}
                  />
                )}
                {pageView === "menu" && (
                  <MenuView
                    data={data}
                    api={api}
                    onTrackIngredients={permitted(currentUser, "inventory", true)
                      ? menuItemId => navigate("inventory", {tab:"recipes", menuItemId})
                      : undefined}
                    onRefresh={refresh}
                    onNotice={notify}
                  />
                )}
                {pageView==='features'&&canReviewFeatures&&<OwnerFeatureAccess data={data} onNavigate={openFeaturePage}/>}
                {pageView==='dashboard'&&(!canReviewFeatures||!permitted(currentUser,'reports'))&&<StaffDashboard key={outletId} data={data} api={api} onNavigate={navigate} now={clock} />}
                {pageView==='dashboard'&&canReviewFeatures&&permitted(currentUser,'reports')&&!hasPlanFeature(currentUser,'analytics')&&<CoreDashboard key={outletId} data={data} api={api} onNavigate={navigate} now={clock}/>}
                {pageView === "reports" && !hasPlanFeature(currentUser,'analytics') && <CoreReports key={outletId} data={data} api={api}/>}
                {pageView === 'dashboard' && canReviewFeatures && permitted(currentUser,'reports') && hasPlanFeature(currentUser,'analytics') && <RestaurantDashboard key={outletId} data={data} api={api} onNavigate={navigate} now={clock}/>}
                {pageView === 'operations' && <OperationsConsole key={outletId} data={data} api={api} onNavigate={navigate} onOpenOrder={openOrder} onPrint={print} onNotice={notify}/>}
                {pageView === "reports" && hasPlanFeature(currentUser,'analytics') && (
                  <AnalyticsView
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                  />
                )}
                {pageView === "tables" && (
                  <TablesView
                    key={outletId}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                    onOpenOrder={openOrder}
                    onNewTableBill={data.user.planAccess?.workspace && usesCounterPickup(data.outlet.serviceWorkflow) ? undefined : startTableBill}
                  />
                )}
                {pageView === 'cooking' && <CookingWorkspace key={outletId} data={data} api={api} onNotice={notify} onNavigate={destination => navigate(destination, {tab:"recipes"})} />}
                {pageView === "inventory" && (
                  <InventoryView
                    key={`${outletId}:${pageView}:${workspaceTarget?.tab || ""}:${workspaceTarget?.menuItemId || ""}`}
                    initialStockTab={workspaceTarget?.view === "inventory" ? workspaceTarget.tab : "stock"}
                    initialRecipeDishId={workspaceTarget?.view === "inventory" ? workspaceTarget.menuItemId : null}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                  />
                )}
                {pageView === "purchases" && (
                  <PurchasesView key={`${outletId}:purchases`} data={data} api={api} onRefresh={refresh} onNotice={notify}
                    onOperatingBills={()=>navigate("finance",{tab:"expenses"})} />
                )}
                {pageView === "customers" && <Customers key={outletId} outlet={data.outlet} api={api}/> }
                {pageView === "team" && (
                  <TeamView
                    key={`${outletId}:${workspaceTarget?.view === "team" ? workspaceTarget.tab : ""}`}
                    initialTab={workspaceTarget?.view === "team" ? workspaceTarget.tab : "attendance"}
                    data={data}
                    api={api}
                    onNotice={notify}
                  />
                )}
                {pageView === "my-attendance" && (
                  <TeamView key={`${outletId}:self:${workspaceTarget?.view === "my-attendance" ? workspaceTarget.tab : ""}`} initialTab={workspaceTarget?.view === "my-attendance" ? workspaceTarget.tab : "attendance"} selfOnly data={data} api={api} onNotice={notify} />
                )}
                {pageView === "tasks" && (
                  <TaskWorkspace
                    key={outletId}
                    data={data}
                    api={api}
                    onNotice={notify}
                  />
                )}
                {pageView === "rights" && (
                  <StaffView
                    key={outletId}
                    data={data}
                    api={api}
                    onNotice={notify}
                  />
                )}
                {pageView === "finance" && (
                  <FinanceView
                    key={outletId}
                    initialTab={workspaceTarget?.view==="finance" ? workspaceTarget.tab : undefined}
                    data={data}
                    api={api}
                    onNotice={notify}
                    onNavigate={navigate}
                  />
                )}
                {pageView === "head-office" && (
                  <HeadOfficeView
                    key={outletId}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                  />
                )}
                {pageView === "delivery" && (
                  <DeliveryView
                    key={outletId}
                    data={data}
                    api={api}
                    onRefresh={refresh}
                    onNotice={notify}
                  />
                )}
                {!pageView && (
                  <div className="op-permission-denied">
                    <ShieldCheck size={36} />
                    <h2>No workspace access assigned</h2>
                    <p>
                      Ask the restaurant owner to assign module permissions to
                      this account.
                    </p>
                  </div>
                )}
                {pageView === "settings" && <SettingsWorkspace key={outletId} activeSection={settingsInitialSection} onSectionChange={(section,options)=>navigate('settings',{section},options)} {...{data,api}} onRefresh={refresh} onNotice={notify} onPassword={()=>setPasswordOpen(true)} onProfileChanged={async()=>{const fresh=await api('/api/session');setSession(fresh);await refresh();}} onOutletCreated={async()=>acceptSession(await api('/api/session'),true)}/>}
              </Suspense>
            )}
          </main>
          <footer className="workspace-footer">
            <span>
              © 2026 Plateora <span className="footer-version">v{appPackage.version}</span>
            </span>
            <span>{data?.license?.kind === "licensed-tenant" ? "Licensed restaurant workspace" : "Local restaurant pilot"} · payment status recorded in Plateora</span>
          </footer>
        </div>
      </div>
      <div className="toast-container" aria-live="polite" aria-atomic="true">
        {notice && (
          <div
            className={`toast ${notice.type === "error" ? "toast-error" : ""}`}
          >
            {notice.type === "error" ? (
              <AlertCircle size={19} />
            ) : (
              <CheckCircle2 size={19} />
            )}
            <span>{notice.message}</span>
            <button
              className="icon-button"
              aria-label="Dismiss notification"
              onClick={() => setNotice(null)}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
      <PrintSheet job={printJob} />
      {passwordOpen&&<Modal title="Change password" onClose={()=>setPasswordOpen(false)}><PasswordChangeForm api={api} onChanged={passwordChanged} onCancel={()=>setPasswordOpen(false)}/></Modal>}
      {signInDevicesOpen && <SignInDevices api={api} onClose={() => setSignInDevicesOpen(false)}/>}
    </>
  );
}
