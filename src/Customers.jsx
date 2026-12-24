import React, {useEffect, useState} from "react";
import {Search} from "lucide-react";
import {money} from "./ui.jsx";
import "./customers.css";

export default function Customers({outlet, api}) {
  const [directory, setDirectory] = useState(null);
  const [filter, setFilter] = useState("");
  const [phone, setPhone] = useState("");
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({outletId: outlet.id});
    if (phone) params.set("phone", phone);
    api(`/api/customers?${params}`, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      if (phone) setProfile(result);
      else setDirectory(result.customers);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [api, outlet.id, phone]);

  const query = filter.trim().toLowerCase();
  const phoneQuery = /^[+\d ()-]+$/.test(query) ? query.replace(/\D/g, "") : "";
  const localPhoneQuery = phoneQuery.replace(/^(?:91|0)(?=\d{10}$)/, "");
  const matches = directory?.filter(customer =>
    customer.name.toLowerCase().includes(query) ||
    (localPhoneQuery && customer.phone.includes(localPhoneQuery)));

  function select(value) {
    if (value === phone) return;
    setError("");
    setProfile(null);
    setPhone(value);
  }

  return <section className="wx-page customers-page">
    <header className="wx-page-heading"><div><h1>Customers</h1><p>Purchase and rewards history for {outlet.name}.</p></div>
      <label className="search-control"><Search size={17}/><input value={filter}
        onChange={event => setFilter(event.target.value)} placeholder="Find a name or mobile number" aria-label="Find a customer"/></label>
    </header>
    {error && <p role="alert">{error}</p>}
    <div className="panel customer-table">
      <table><thead><tr><th scope="col">Customer</th><th scope="col">Mobile</th><th scope="col">Paid bills</th><th scope="col">Total paid</th><th scope="col">Available points</th></tr></thead>
        <tbody>{matches?.map(customer => <tr key={customer.phone}>
          <td><button type="button" className="button secondary" aria-pressed={phone === customer.phone}
            onClick={() => select(customer.phone)}>{customer.name || "View customer"}</button></td>
          <td>{customer.phone}</td><td>{customer.purchases}</td><td>{money(customer.totalPaise)}</td><td>{customer.points}</td>
        </tr>)}</tbody>
      </table>
      {directory && !matches.length && <p>{query ? "No matching customers." : "Customers appear here after paying a bill linked to their mobile number."}</p>}
      {!directory && !error && <p role="status">Loading customers…</p>}
    </div>
    {phone && <section className="panel customer-profile" aria-label="Customer history">
      <header><div><h2>{profile?.name || phone}</h2>
        {profile && <p>{phone} · {profile.points} points available</p>}</div>
        <button className="button secondary" onClick={() => select("")}>Close history</button></header>
      {!profile && !error && <p role="status">Loading purchase history…</p>}
      {profile && <div className="customer-table"><table><thead><tr><th scope="col">Bill</th><th scope="col">Paid on</th><th scope="col">Amount paid</th><th scope="col">Points earned</th><th scope="col">Points redeemed</th><th scope="col">Status</th></tr></thead>
        <tbody>{profile.orders.map(order => <tr key={order.id}>
          <td>{order.number}</td><td>{new Date(order.paidAt).toLocaleString("en-IN", {timeZone: "Asia/Kolkata"})}</td>
          <td>{money(order.totalPaise)}</td><td>{order.earned}</td><td>{order.redeemed}</td><td>{order.credited ? "Credited · points reversed" : "Paid"}</td>
        </tr>)}</tbody></table></div>}
    </section>}
  </section>;
}
