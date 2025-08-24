import React, { useEffect, useMemo, useState } from "react";
import { Search, Filter, ArrowUpDown } from "lucide-react";

const fmtMoney = v => (v == null ? "N/A" : v >= 1000 ? `$${(v/1000).toFixed(1)}B` : `$${v.toFixed(1)}M`);
const fmtNum = v => (v == null ? "N/A" : `${Number(v).toFixed(1)}x`);

export default function FinancialDataDashboard() {
  const [raw, setRaw] = useState([]);
  const [q, setQ] = useState("");
  const [sector, setSector] = useState("All");
  const [industry, setIndustry] = useState("All");
  const [country, setCountry] = useState("All");
  const [hideUnknowns, setHideUnknowns] = useState(false);
  const [sort, setSort] = useState({ key: "dealValue", dir: "desc" });

  useEffect(() => {
    fetch("/data/deals.json").then(r => r.json()).then(setRaw).catch(() => setRaw([]));
  }, []);

  const sectors = useMemo(() => ["All", ...Array.from(new Set(raw.map(d => d.sector || "Unknown")))], [raw]);
  const industries = useMemo(() => ["All", ...Array.from(new Set(raw.map(d => d.industry || "Unknown")))], [raw]);
  const countries = useMemo(() => ["All", ...Array.from(new Set(raw.map(d => d.country || "Unknown")))], [raw]);

  const view = useMemo(() => {
    const txt = s => (s || "").toLowerCase();
    let rows = raw.filter(d => {
      const textHit =
        txt(d.acquirer || "").includes(txt(q)) ||
        txt(d.target || "").includes(txt(q));
      const sectorHit = sector === "All" || (d.sector || "Unknown") === sector;
      const industryHit = industry === "All" || (d.industry || "Unknown") === industry;
      const countryHit = country === "All" || (d.country || "Unknown") === country;
      const unknownOK = !hideUnknowns || (d.sector && d.industry && d.country);
      return textHit && sectorHit && industryHit && countryHit && unknownOK;
    });

    const dir = sort.dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      const ka = a[sort.key];
      const kb = b[sort.key];
      if (typeof ka === "number" && typeof kb === "number") return (ka - kb) * dir;
      if (sort.key === "date") return (new Date(ka) - new Date(kb)) * dir;
      return String(ka || "").localeCompare(String(kb || "")) * dir;
    });
    return rows;
  }, [raw, q, sector, industry, country, hideUnknowns, sort]);

  const totalValue = view.reduce((s, d) => s + (d.dealValue || 0), 0);
  const avgValue = view.length ? totalValue / view.length : 0;

  const hdr = (label, key) => (
    <th
      className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer select-none"
      onClick={() =>
        setSort(s => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }))
      }
      title="Sort"
    >
      <span className="inline-flex items-center gap-1">
        {label}
        <ArrowUpDown className="h-3 w-3 opacity-60" />
      </span>
    </th>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">Financial Data Analytics</h1>
            <p className="text-gray-600">M&A Deals, Valuations & Market Intelligence</p>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Search acquirer or target.."
              className="pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <KPI label="Total Deal Value" value={fmtMoney(totalValue)} />
        <KPI label="Total Deals" value={view.length.toString()} />
        <KPI label="Avg Deal Size" value={fmtMoney(avgValue)} />
      </div>

      {/* Filters */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3 mb-4">
          <Filter className="h-4 w-4 text-gray-500" />
          <Select label="Sector" value={sector} setValue={setSector} options={sectors} />
          <Select label="Industry" value={industry} setValue={setIndustry} options={industries} />
          <Select label="Country" value={country} setValue={setCountry} options={countries} />
          <label className="ml-auto inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hideUnknowns} onChange={e => setHideUnknowns(e.target.checked)} />
            Hide Unknowns
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12">
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Deal</th>
                  {hdr("Value", "dealValue")}
                  {hdr("Date", "date")}
                  {hdr("EV/Revenue", "evRevenue")}
                  {hdr("EV/EBITDA", "evEbitda")}
                  {hdr("P/E", "peRatio")}
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Sector</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Industry</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Country</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {view.map((d, i) => (
                  <tr key={i} className="hover:bg-gray-50">
                    <td className="px-6 py-4">
                      <div className="text-sm font-semibold">{d.acquirer || "Unknown"}</div>
                      <div className="text-sm text-gray-600">acquiring {d.target || "Unknown"}</div>
                    </td>
                    <td className="px-6 py-4 text-sm">{fmtMoney(d.dealValue)}</td>
                    <td className="px-6 py-4 text-sm">{d.date || "—"}</td>
                    <td className="px-6 py-4 text-sm">{fmtNum(d.evRevenue)}</td>
                    <td className="px-6 py-4 text-sm">{fmtNum(d.evEbitda)}</td>
                    <td className="px-6 py-4 text-sm">{fmtNum(d.peRatio)}</td>
                    <td className="px-6 py-4"><Badge>{d.sector || "Unknown"}</Badge></td>
                    <td className="px-6 py-4"><Badge>{d.industry || "Unknown"}</Badge></td>
                    <td className="px-6 py-4"><Badge>{d.country || "Unknown"}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function KPI({label, value}) {
  return (
    <div className="bg-white rounded-lg shadow p-6">
      <div className="text-sm text-gray-600">{label}</div>
      <div className="mt-2 text-2xl font-bold">{value}</div>
    </div>
  );
}
function Select({ label, value, setValue, options }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-gray-600">{label}</span>
      <select value={value} onChange={e => setValue(e.target.value)} className="border rounded-md px-3 py-2">
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}
function Badge({ children }) {
  return (
    <span className="px-2 py-0.5 inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 text-blue-800">
      {children}
    </span>
  );
}
