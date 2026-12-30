// How this department writes money and dates. A plain module: the person's
// timeline is put together on the server, and a server file must not import
// a runtime value from a "use client" one.

// The space is a non-breaking one, so ₹ never ends a line without its number.
export const inr = (n: number) => `₹\u00a0${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** India time whoever is asking: the server runs on UTC. */
export const dayShort = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const inIndia = (iso: string | null) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(t) ? null : new Date(t + 5.5 * 3600_000);
};
/** Written by hand, not toLocale: the server and a browser do not always
 *  agree on "Sept" or on the space before "pm", and React then redraws. */
export const dayLong = (iso: string | null) => {
  const d = inIndia(iso);
  return d && `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const stamp = (iso: string | null) => {
  const d = inIndia(iso);
  if (!d) return null;
  const h = d.getUTCHours();
  return `${dayLong(iso)}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
/** Today in India, as an input[type=date] wants it. */
export const todayIst = (at: number = Date.now()) => new Date(at + 5.5 * 3600_000).toISOString().slice(0, 10);

export const people = (n: number) => `${n} employee${n === 1 ? "" : "s"}`;
export const daysText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
