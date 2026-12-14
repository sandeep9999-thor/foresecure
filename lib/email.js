import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
// Must be on a domain you have verified in Resend, e.g.
// "ForeSecure Alerts <alerts@yourdomain.com>".
const FROM = process.env.ALERT_FROM_EMAIL;

const RISK_COLORS = { HIGH: "#C42032", MEDIUM: "#D9700F", LOW: "#B8900B" };

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

function formatUtc(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }) + " UTC";
}

function distanceText(km) {
  return km < 1 ? "less than 1 km" : `about ${Math.round(km)} km`;
}

export function buildAlertEmail(emp, alert, km) {
  const risk = alert.risk || "LOW";
  const color = RISK_COLORS[risk] || RISK_COLORS.LOW;
  const where = alert.location?.name || "your area";
  const dist = distanceText(km);
  const when = formatUtc(alert.publishedAt);

  const subject = `[${risk}] ${alert.tag || "Alert"} near ${emp.location}: ${alert.title}`.slice(0, 180);

  const html = `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#0C1B2A">
  <p style="font-size:15px">Hi ${esc(emp.name)},</p>
  <p style="font-size:15px;line-height:1.5">
    ForeSecure picked up an incident ${dist} from your work location (${esc(emp.location)}).
  </p>
  <div style="border:1px solid #DCE3EC;border-left:4px solid ${color};border-radius:8px;padding:16px 18px;margin:18px 0">
    <span style="display:inline-block;font-size:11px;font-weight:bold;letter-spacing:.08em;color:${color};border:1px solid ${color};border-radius:4px;padding:2px 7px">${esc(risk)} RISK</span>
    <span style="font-size:12px;color:#4A5A6E;margin-left:8px">${esc(alert.tag || "")}</span>
    <h2 style="font-size:18px;line-height:1.35;margin:12px 0 8px">${esc(alert.title)}</h2>
    ${alert.description ? `<p style="font-size:14px;line-height:1.55;color:#33435A;margin:0 0 10px">${esc(alert.description)}</p>` : ""}
    <p style="font-size:13px;color:#4A5A6E;margin:0">
      ${esc(where)} &middot; ${esc(alert.source || "")}${when ? ` &middot; ${esc(when)}` : ""}
    </p>
  </div>
  ${alert.url ? `<a href="${esc(alert.url)}" style="display:inline-block;background:#1D63C4;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:14px;font-weight:bold">Read the full report</a>` : ""}
  <p style="font-size:12px;color:#6B7A8D;line-height:1.5;margin-top:26px">
    Distances are approximate: they are measured to the town named in the report, not the exact street.
    You are receiving this because your organization registered your work location with ForeSecure.
  </p>
</div>`;

  const text = [
    `Hi ${emp.name},`,
    ``,
    `ForeSecure picked up an incident ${dist} from your work location (${emp.location}).`,
    ``,
    `[${risk} RISK] ${alert.title}`,
    alert.description || "",
    `${where} - ${alert.source || ""}${when ? ` - ${when}` : ""}`,
    alert.url ? `Full report: ${alert.url}` : "",
    ``,
    `Distances are approximate. You are receiving this because your organization registered your work location with ForeSecure.`,
  ].join("\n");

  return { from: FROM, to: emp.email, subject, html, text };
}

// Resend's batch endpoint takes up to 100 emails per call, which keeps us well
// clear of its per-second rate limit when many employees match at once.
export async function sendBatch(messages) {
  const { data, error } = await resend.batch.send(messages);
  if (error) throw new Error(error.message || "Resend rejected the batch");
  return data;
}
