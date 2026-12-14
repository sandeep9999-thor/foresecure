import React, { useRef, useState } from "react";
import { ArrowRight, Upload, Trash2, UserPlus, Users, MapPin } from "lucide-react";
import { T } from "./theme";

/* ===========================================================================
   Employee locations — internal page.
   The organization registers each employee's work location here. A scheduled
   job (/api/notify) emails an employee whenever an alert lands within their
   radius. Uses the same CSS classes as the rest of the site (fs-field, fs-btn,
   fs-card, fs-history-table), which App.jsx defines globally.
   =========================================================================== */

const EMPTY_FORM = { name: "", email: "", location: "", radiusKm: "50" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callApi(method, password, body) {
  const res = await fetch("/api/employees", {
    method,
    headers: { "Content-Type": "application/json", "x-admin-password": password },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

// Minimal CSV parser. Handles quoted fields, which matters here because
// locations routinely contain commas ("Whitefield, Bengaluru, India").
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

// Accepts a header row (name, email, location, radius — any order) or, with no
// header, assumes columns in that order.
function rowsToEmployees(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = head.includes("email");
  const col = hasHeader
    ? {
        name: head.indexOf("name"),
        email: head.indexOf("email"),
        location: head.findIndex((h) => h.includes("location") || h === "city"),
        radius: head.findIndex((h) => h.includes("radius")),
      }
    : { name: 0, email: 1, location: 2, radius: 3 };
  const get = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : "");
  return (hasHeader ? rows.slice(1) : rows).map((r) => ({
    name: get(r, col.name),
    email: get(r, col.email),
    location: get(r, col.location),
    radiusKm: get(r, col.radius),
  }));
}

export default function EmployeesPage({ onBack }) {
  const [password, setPassword] = useState("");
  const [items, setItems] = useState(null);          // null = not unlocked yet
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState(null);
  const [lastAdded, setLastAdded] = useState(null);

  const [csv, setCsv] = useState(null);              // { done, total, failures, finished, error }
  const fileRef = useRef(null);

  const [confirmId, setConfirmId] = useState(null);
  const [listError, setListError] = useState(null);

  const importing = csv && !csv.finished && !csv.error;

  function unlock(e) {
    e.preventDefault();
    setUnlocking(true);
    setUnlockError(null);
    callApi("GET", password)
      .then((d) => setItems(d.items || []))
      .catch((err) => setUnlockError(err.message))
      .finally(() => setUnlocking(false));
  }

  function addOne(e) {
    e.preventDefault();
    setAdding(true);
    setFormError(null);
    setLastAdded(null);
    callApi("POST", password, form)
      .then((d) => {
        setItems(d.items || []);
        setLastAdded(form.name);
        setForm(EMPTY_FORM);
      })
      .catch((err) => setFormError(err.message))
      .finally(() => setAdding(false));
  }

  async function importFile(file) {
    if (!file) return;
    const list = rowsToEmployees(parseCSV(await file.text()));
    if (!list.length) {
      setCsv({ error: "That file has no rows. Use the columns name, email, location, radius." });
      return;
    }
    const failures = [];
    for (let i = 0; i < list.length; i++) {
      setCsv({ done: i, total: list.length, failures: [...failures] });
      try {
        const d = await callApi("POST", password, list[i]);
        setItems(d.items || []);
      } catch (err) {
        failures.push(`${list[i].email || list[i].name || `Row ${i + 1}`}: ${err.message}`);
      }
      // The map lookup service allows about one request per second.
      if (i < list.length - 1) await sleep(1100);
    }
    setCsv({ done: list.length, total: list.length, failures, finished: true });
    if (fileRef.current) fileRef.current.value = "";
  }

  function remove(id) {
    setListError(null);
    callApi("DELETE", password, { id })
      .then((d) => { setItems(d.items || []); setConfirmId(null); })
      .catch((err) => setListError(err.message));
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <section className="fs-wrap" style={{ maxWidth: 1100, paddingTop: 44, paddingBottom: 100 }}>
      <button onClick={onBack} className="fs-navlink"
        style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 28, fontWeight: 600 }}>
        <ArrowRight size={15} style={{ transform: "rotate(180deg)" }} /> Back
      </button>

      <h1 className="fs-display" style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-.03em" }}>
        Employee locations
      </h1>
      <p style={{ fontSize: 14, color: T.inkMid, marginTop: 10, maxWidth: 620, lineHeight: 1.6 }}>
        Add where each employee works. When an alert is reported within their radius, they get an
        email about it — once per alert, as soon as it appears on the live feed.
      </p>

      {items === null ? (
        <div style={{ marginTop: 26, maxWidth: 400 }}>
          <form onSubmit={unlock} style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
            <label className="fs-field" style={{ flex: 1 }}><span>Password</span>
              <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button type="submit" disabled={unlocking} className="fs-btn" style={{ opacity: unlocking ? .65 : 1 }}>
              {unlocking ? "Checking…" : "Open"}
            </button>
          </form>
          {unlockError && <div className="fs-error" style={{ marginTop: 12 }}>{unlockError}</div>}
        </div>
      ) : (
        <>
          <div className="fs-g2" style={{ marginTop: 30, alignItems: "start" }}>
            {/* ---- add one ---- */}
            <form onSubmit={addOne} className="fs-card" style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 600, fontSize: 15.5 }}>
                <UserPlus size={17} color={T.gold} /> Add an employee
              </div>
              <label className="fs-field"><span>Name</span>
                <input required value={form.name} onChange={set("name")} />
              </label>
              <label className="fs-field"><span>Work email</span>
                <input required type="email" value={form.email} onChange={set("email")} />
              </label>
              <div style={{ display: "flex", gap: 12 }}>
                <label className="fs-field" style={{ flex: 3 }}><span>Work location</span>
                  <input required value={form.location} onChange={set("location")} placeholder="Whitefield, Bengaluru, India" />
                </label>
                <label className="fs-field" style={{ flex: 1, minWidth: 90 }}><span>Radius (km)</span>
                  <input type="number" min="1" max="500" value={form.radiusKm} onChange={set("radiusKm")} />
                </label>
              </div>
              {formError && <div className="fs-error">{formError}</div>}
              {lastAdded && !formError && (
                <div style={{ fontSize: 13, color: T.inkMid }}>Added {lastAdded}.</div>
              )}
              <button type="submit" disabled={adding || importing} className="fs-btn"
                style={{ justifyContent: "center", opacity: adding || importing ? .65 : 1 }}>
                {adding ? "Finding location…" : "Add employee"}
              </button>
            </form>

            {/* ---- CSV import ---- */}
            <div className="fs-card" style={{ padding: 24 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 600, fontSize: 15.5 }}>
                <Upload size={17} color={T.gold} /> Import from a spreadsheet
              </div>
              <p style={{ fontSize: 13.5, color: T.inkMid, marginTop: 12, lineHeight: 1.6 }}>
                Save the sheet as CSV with the columns <span className="fs-mono" style={{ color: T.ink }}>name, email, location, radius</span>.
                Radius is optional and defaults to 50 km. Each row takes about a second, because every
                location is looked up on the map.
              </p>
              <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: "none" }}
                onChange={(e) => importFile(e.target.files?.[0])} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={importing || adding}
                className="fs-btn-ghost" style={{ marginTop: 16, opacity: importing ? .65 : 1 }}>
                <Upload size={15} /> {importing ? `Importing ${csv.done + 1} of ${csv.total}…` : "Choose CSV file"}
              </button>

              {csv?.error && <div className="fs-error" style={{ marginTop: 12 }}>{csv.error}</div>}
              {csv?.finished && (
                <div style={{ marginTop: 14, fontSize: 13.5, color: T.ink }}>
                  Imported {csv.total - csv.failures.length} of {csv.total}.
                </div>
              )}
              {csv?.failures?.length > 0 && (
                <ul style={{ marginTop: 10, paddingLeft: 18, fontSize: 12.5, color: T.red, lineHeight: 1.6 }}>
                  {csv.failures.map((f) => <li key={f}>{f}</li>)}
                </ul>
              )}
            </div>
          </div>

          {/* ---- list ---- */}
          <div style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 40, marginBottom: 14, fontWeight: 600, fontSize: 15.5 }}>
            <Users size={17} color={T.gold} /> Registered employees
            <span style={{ fontWeight: 500, color: T.inkLow, fontSize: 13.5 }}>({items.length})</span>
          </div>
          {listError && <div className="fs-error" style={{ marginBottom: 12 }}>{listError}</div>}

          {items.length === 0 ? (
            <div className="fs-card" style={{ padding: 36, textAlign: "center" }}>
              <MapPin size={22} color={T.inkLow} style={{ marginBottom: 10 }} />
              <p style={{ fontSize: 14.5, color: T.ink, fontWeight: 500 }}>No employees yet.</p>
              <p style={{ fontSize: 13.5, color: T.inkMid, marginTop: 6 }}>
                Add one above, or import your staff list from a spreadsheet.
              </p>
            </div>
          ) : (
            <div className="fs-history-table-wrap">
              <table className="fs-history-table" style={{ minWidth: 760 }}>
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Work location</th><th>Radius</th><th /></tr>
                </thead>
                <tbody>
                  {items.map((emp) => (
                    <tr key={emp.id}>
                      <td style={{ fontWeight: 500 }}>{emp.name}</td>
                      <td style={{ color: T.inkMid }}>{emp.email}</td>
                      <td>
                        <div>{emp.location}</div>
                        {/* What the map lookup actually matched — lets the team spot a wrong match. */}
                        <div style={{ fontSize: 11.5, color: T.inkLow, marginTop: 3, maxWidth: 380 }}>
                          Matched: {emp.resolvedLocation}
                        </div>
                      </td>
                      <td className="fs-mono" style={{ whiteSpace: "nowrap", color: T.inkMid }}>{emp.radiusKm} km</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {confirmId === emp.id ? (
                          <span style={{ display: "inline-flex", gap: 12 }}>
                            <button onClick={() => remove(emp.id)} className="fs-navlink" style={{ color: T.red, fontWeight: 600 }}>
                              Remove
                            </button>
                            <button onClick={() => setConfirmId(null)} className="fs-navlink">Keep</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmId(emp.id)} className="fs-icon-btn" aria-label={`Remove ${emp.name}`}
                            style={{ display: "inline-flex" }}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
