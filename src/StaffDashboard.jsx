import React, { useRef, useState } from 'react';
import { ArrowUpRight, ChefHat, CheckCircle2, ClipboardList, Clock3, ShoppingBag, Utensils } from 'lucide-react';
import { DashboardHeading, dashboardGreeting } from './DashboardFront.jsx';
import { permitted } from './OperationalViews.jsx';
import { Metric, Panel, WorkspaceState, useWorkspace } from './WorkspaceKit.jsx';
import { command, today } from './business-data.js';
import { shortTime, statusLabel } from './ui.jsx';
import './staff-dashboard.css';
import {attendanceClockBody} from './attendance-location.js';

const completed = new Set(['completed','closed','cancelled']);
const kitchenDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const roleTitle = {chef:'Kitchen team',cashier:'Cashier',waiter:'Table service',staff:'Team member'};
const activityLabels = {
  'task.completed':'Completed a task', 'order.created':'Entered an order',
  'order.paid':'Recorded a payment', 'order.collected':'Handed over an order',
  'kitchen.started':'Started preparing a ticket', 'kitchen.ready':'Marked a ticket ready',
  'kitchen.served':'Marked a ticket served',
};

function Shortcut({ label, onClick }) {
  return <button type="button" className="button secondary" onClick={onClick}>{label}<ArrowUpRight size={15} /></button>;
}

function ShiftPanel({ remote, api, outletId, now, onNavigate }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(false);
  const attempt = useRef(null);
  const self = remote.value?.self;
  const entry = self?.openAttendance || self?.todayAttendance;
  const hasShift = Boolean(entry?.clockIn && !entry?.clockOut);
  const onBreak = Boolean(entry?.breakStartedAt);
  const start = Date.parse(entry?.clockIn);
  const end = Date.parse(entry?.clockOut || entry?.breakStartedAt) || now.getTime();
  const minutes = Number.isFinite(start) ? Math.max(0, Math.floor((end - start) / 60000) - (entry.breakMinutes || 0)) : 0;
  const status = onBreak ? 'On break' : hasShift ? 'Clocked in' : entry?.clockOut ? 'Shift complete' : 'Ready to clock in';
  const canClock = remote.value?.capabilities.clockSelf && !remote.error && !remote.loading && !busy;
  async function clock(action) {
    if (busy || !action) return;
    setBusy(true);
    setError('');
    try {
      if (!attempt.current) {
        try {
          attempt.current=await attendanceClockBody({outletId,action,commandId:command()},remote.value?.capabilities?.locationRequired);
        } catch (failure) {
          setError(failure.message);
          return;
        }
      }
      await api('/api/team/me/attendance',{method:'POST',body:attempt.current});
      attempt.current = null;
      setRetry(false);
      remote.refresh();
    } catch (failure) {
      const uncertain = !failure.status || failure.status >= 500;
      setError(failure.message);
      setRetry(uncertain);
      if (!uncertain) { attempt.current = null; remote.refresh(); }
    } finally {
      setBusy(false);
    }
  }
  return <Panel title="My shift" action={<Shortcut label="My attendance" onClick={() => onNavigate('my-attendance')} />}>
    {!remote.value ? <WorkspaceState remote={remote} /> : <div className="staff-panel-body">
      {!self?.employee ? <p>Ask your manager or owner to link your login to your employee profile.</p> : <>
        <strong role="status">{status}</strong>
        <dl className="staff-shift-times">
          <div><dt>Clock in</dt><dd>{entry?.clockIn ? shortTime(entry.clockIn) : '—'}</dd></div>
          <div><dt>Clock out</dt><dd>{entry?.clockOut ? shortTime(entry.clockOut) : '—'}</dd></div>
          <div><dt>Time worked</dt><dd>{Math.floor(minutes/60)}h {minutes%60}m</dd></div>
        </dl>
        {entry?.date && entry.date !== today() && <p>Current shift started on {entry.date}.</p>}
        {remote.value.capabilities?.locationRequired && <p>Clock-in and clock-out require your location at this outlet.</p>}
        <div className="wx-actions">
          {retry ? <button className="button primary" disabled={busy} onClick={() => clock(attempt.current?.action)}>Retry attendance update</button>
          : remote.value.capabilities.clockSelf && (!entry?.clockIn
            ? <button className="button primary" disabled={!canClock} onClick={() => clock('in')}>Clock in</button>
            : hasShift && <>
              <button className="button secondary" disabled={!canClock} onClick={() => clock(onBreak ? 'break-end' : 'break-start')}>{onBreak ? 'End break' : 'Start break'}</button>
              <button className="button primary" disabled={!canClock || onBreak} onClick={() => clock('out')}>Clock out</button>
            </>)}
        </div>
      </>}
      {error && <p className="error-message" role="alert">{error}</p>}
      {remote.error && <WorkspaceState remote={remote} />}
    </div>}
  </Panel>;
}

function serviceMetrics(data, counts, day) {
  if (data.user.role === 'chef' && permitted(data.user,'kitchen')) {
    const tickets = data.kitchenTickets;
    const readyToday = tickets.filter(ticket => ticket.kitchenStatus === 'ready' &&
      (ticket.readyAt || ticket.createdAt) && kitchenDay.format(new Date(ticket.readyAt || ticket.createdAt)) === day);
    return ['Kitchen queue','kitchen',[
      ['Pending tickets',tickets.filter(ticket => ticket.kitchenStatus === 'pending').length,ClipboardList],
      ['In progress',tickets.filter(ticket => ticket.kitchenStatus === 'preparing').length,ChefHat],
      ['Completed today',readyToday.length,CheckCircle2],
    ]];
  }
  if (data.user.role === 'cashier' && permitted(data.user,'billing')) return ['My counter activity','pos',[
    ['Orders entered today',counts['order.created'],ClipboardList],
    ['Payments recorded today',counts['order.paid'],CheckCircle2],
    ['Pickups handed over today',counts['order.collected'],ShoppingBag],
  ]];
  if (data.user.role === 'waiter' && permitted(data.user,'billing')) return ['My table service',permitted(data.user,'tables') ? 'tables' : 'pos',[
    ['Orders entered today',counts['order.created'],ClipboardList],
    ['Kitchen tickets served today',counts['kitchen.served'],Utensils],
  ]];
  return null;
}

export default function StaffDashboard({ data, api, onNavigate, now }) {
  const outletId = data.outlet.id, day = today();
  const query = `outletId=${encodeURIComponent(outletId)}`;
  const activity = useWorkspace(api,`/api/my-dashboard?${query}`);
  const attendance = useWorkspace(api,permitted(data.user,'attendance') ? `/api/team?${query}&self=1&date=${day}` : null);
  const tasks = useWorkspace(api,permitted(data.user,'tasks') ? `/api/tasks/workspace?${query}&self=1` : null);
  const openTasks = (tasks.value?.tasks || []).filter(task => !completed.has(task.status) &&
    (!task.startAt || Date.parse(task.startAt) <= now.getTime()));
  const area = serviceMetrics(data,activity.value?.counts || {},day);
  const [heading, route, metrics] = area || [];
  const pendingLeave = attendance.value?.leaves?.filter(request => request.status === "pending").length || 0;
  const pendingCorrections = attendance.value?.corrections?.filter(request => request.status === "pending").length || 0;
  return <section className="wx-page dash-report staff-dashboard">
    <DashboardHeading personal data={data} title={dashboardGreeting(data.user.name,now)} description="Have a good shift. Here’s what needs your attention today." />
    <div className="staff-dashboard-grid">
      {attendance.loading || attendance.value || attendance.error ? <ShiftPanel remote={attendance} {...{api,outletId,now,onNavigate}} /> : null}
      {area && <Panel title={heading} subtitle={roleTitle[data.user.role]} action={<Shortcut label={route === 'kitchen' ? 'Kitchen display' : route === 'tables' ? 'Floor & tables' : 'Point of sale'} onClick={() => onNavigate(route)} />}>
        <div className="staff-role-metrics">{metrics.map(([label,value,icon]) => <Metric key={label} label={label} value={value ?? '—'} icon={icon} />)}</div>
        {activity.error && data.user.role !== 'chef' && <WorkspaceState remote={activity} />}
      </Panel>}
      {permitted(data.user,'tasks') && <Panel title="My tickets" subtitle={tasks.value ? `${openTasks.length} active · ${activity.value?.counts['task.completed'] ?? '—'} completed today` : undefined}
        action={<Shortcut label="Tasks & issues" onClick={() => onNavigate('tasks')} />}>
        {!tasks.value ? <WorkspaceState remote={tasks} /> : <div className="staff-panel-body">
          {openTasks.length ? <ul className="staff-dashboard-list">{openTasks.slice(0,5).map(task => <li key={task.id}><strong>{task.title}</strong><span>{statusLabel(task.status)}</span></li>)}</ul>
          : <p>No active tickets assigned.</p>}
          {tasks.error && <WorkspaceState remote={tasks} />}
        </div>}
      </Panel>}
      {attendance.value?.self?.employee && <Panel title="Leave and attendance requests">
        <div className="staff-panel-body staff-request-actions">
          <div><span>{pendingLeave} leave pending</span><Shortcut label="My leave" onClick={() => onNavigate("my-attendance",{tab:"leaves"})}/></div>
          <div><span>{pendingCorrections} attendance pending</span><Shortcut label="Attendance requests" onClick={() => onNavigate("my-attendance",{tab:"corrections"})}/></div>
        </div>
      </Panel>}
      <Panel title="My recent activity" subtitle="Your recorded actions today">
        {!activity.value ? <WorkspaceState remote={activity} /> : <div className="staff-panel-body">
          {activity.value.recent.length ? <ul className="staff-dashboard-list">{activity.value.recent.map(({action,createdAt},index) =>
            <li key={`${action}:${createdAt}:${index}`}><strong>{activityLabels[action]}</strong><span>{shortTime(createdAt)}</span></li>)}</ul>
          : <p><Clock3 size={15} aria-hidden="true" /> No activity recorded today.</p>}
          {activity.error && <WorkspaceState remote={activity} />}
        </div>}
      </Panel>
    </div>
  </section>;
}
