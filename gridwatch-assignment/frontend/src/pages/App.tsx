import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { Card } from '../components/Card';
import { UserProvider, useUser } from '../context/UserContext';
import { useSocket } from '../hooks/useSocket';

type Me = { id: string; name: string; email: string; role: string; zoneIds: string[] };
type Zone = { id: string; name: string };

type Sensor = {
  id: string;
  sensor_key: string;
  label: string;
  zone_name: string;
  status: string;
  last_seen_at: string;
  suppressed: boolean;
};

type Alert = {
  id: string;
  sensor_key: string;
  sensor_label: string;
  zone_name: string;
  severity: string;
  status: string;
  assigned_name: string;
  created_at: string;
};

type HistoryRow = {
  id: string;
  reading_timestamp: string;
  voltage: string;
  current: string;
  temperature: string;
  status_code: string;
  triggered_anomaly: boolean;
  anomalies: { rule_type: string; severity: string; message: string; alert_id: string }[];
};

type PagedResponse<T> = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  data: T[];
};

type SensorResponse = PagedResponse<Sensor> & {
  summary: Record<string, number>;
};

const defaultHistoryWindow = () => ({
  from: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
  to: new Date().toISOString(),
});

/* ─── Stat Card ─── */
function StatCard({
  title,
  value,
  tone,
  icon,
}: {
  title: string;
  value: number | string;
  tone: 'healthy' | 'warning' | 'critical' | 'silent';
  icon: React.ReactNode;
}) {
  const palette = {
    critical: {
      ring: 'ring-rose-500/30',
      bg: 'from-rose-500/[0.06] to-rose-900/[0.02]',
      iconBg: 'bg-rose-500/15 text-rose-400',
      accent: 'bg-rose-500',
      text: 'text-rose-100',
    },
    warning: {
      ring: 'ring-amber-500/30',
      bg: 'from-amber-500/[0.06] to-amber-900/[0.02]',
      iconBg: 'bg-amber-500/15 text-amber-400',
      accent: 'bg-amber-500',
      text: 'text-amber-100',
    },
    silent: {
      ring: 'ring-violet-500/30',
      bg: 'from-violet-500/[0.06] to-violet-900/[0.02]',
      iconBg: 'bg-violet-500/15 text-violet-400',
      accent: 'bg-violet-500',
      text: 'text-violet-100',
    },
    healthy: {
      ring: 'ring-emerald-500/30',
      bg: 'from-emerald-500/[0.06] to-emerald-900/[0.02]',
      iconBg: 'bg-emerald-500/15 text-emerald-400',
      accent: 'bg-emerald-500',
      text: 'text-emerald-100',
    },
  };

  const c = palette[tone];

  return (
    <div
      className={`group relative overflow-hidden rounded-2xl ring-1 ${c.ring} bg-gradient-to-br ${c.bg} transition-all duration-300 hover:ring-2`}
    >
      {/* Accent top line */}
      <div className={`h-[2px] ${c.accent} opacity-50`} />

      <div className="relative p-5">
        {/* Background icon watermark */}
        <div className="pointer-events-none absolute -bottom-3 -right-3 text-white/[0.03] transition-transform duration-500 group-hover:scale-110">
          <svg width="80" height="80" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="12" r="10" />
          </svg>
        </div>

        <div className="flex items-start justify-between">
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.3em] text-slate-500">
              {title}
            </div>
            <div className={`mt-2 text-4xl font-bold tabular-nums tracking-tight ${c.text}`}>
              {value}
            </div>
          </div>
          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${c.iconBg}`}>
            {icon}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Toolbar Controls ─── */
function ToolbarSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...props}
        className={`h-10 w-full cursor-pointer appearance-none rounded-xl border border-slate-700/60 bg-slate-900/80 pl-3.5 pr-9 text-[13px] text-slate-300 outline-none transition-all duration-200 hover:border-slate-600 focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 ${props.className || ''}`}
      />
      <svg
        className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
      </svg>
    </div>
  );
}

function ToolbarInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      {props.type !== 'datetime-local' && (
        <svg
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
          />
        </svg>
      )}
      <input
        {...props}
        className={`h-10 w-full rounded-xl border border-slate-700/60 bg-slate-900/80 text-[13px] text-slate-300 placeholder:text-slate-600 outline-none transition-all duration-200 hover:border-slate-600 focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 ${
          props.type === 'datetime-local' ? 'px-3.5' : 'pl-9 pr-3.5'
        } ${props.className || ''}`}
      />
    </div>
  );
}

/* ─── Pager ─── */
function Pager({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-800/60 pt-4">
      <div className="text-[13px] text-slate-500">
        Page{' '}
        <span className="rounded-md bg-slate-800/80 px-2 py-0.5 font-semibold text-white">
          {page}
        </span>{' '}
        of{' '}
        <span className="font-semibold text-slate-300">{totalPages}</span>
      </div>
      <div className="flex gap-1.5">
        <button
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/60 bg-slate-900/60 px-3 text-[13px] text-slate-400 transition-all duration-200 hover:border-slate-600 hover:text-white disabled:pointer-events-none disabled:opacity-30"
        >
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Prev
        </button>
        <button
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/60 bg-slate-900/60 px-3 text-[13px] text-slate-400 transition-all duration-200 hover:border-slate-600 hover:text-white disabled:pointer-events-none disabled:opacity-30"
        >
          Next
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ─── Live Indicator ─── */
function LivePulse() {
  return (
    <div className="flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/[0.08] px-3 py-1">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
      </span>
      <span className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-emerald-400">
        Live
      </span>
    </div>
  );
}

/* ─── Time Ago Helper ─── */
function timeAgo(dateString: string) {
  if (!dateString) return 'Never seen';
  const diff = Date.now() - new Date(dateString).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(dateString).toLocaleDateString();
}

/* ─── Dashboard ─── */
function Dashboard() {
  const { seedUsers, activeUser, setActiveUserId } = useUser();

  const [me, setMe] = useState<Me | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [selectedSensor, setSelectedSensor] = useState<string>('');
  const [error, setError] = useState('');

  const [sensorResponse, setSensorResponse] = useState<SensorResponse | null>(null);
  const [alertsResponse, setAlertsResponse] = useState<PagedResponse<Alert> | null>(null);
  const [historyResponse, setHistoryResponse] = useState<PagedResponse<HistoryRow> | null>(null);

  const [sensorFilters, setSensorFilters] = useState({
    q: '',
    status: '',
    zone_id: '',
    suppressed: '',
    sort_by: 'sensor_key',
    sort_dir: 'asc',
    page: 1,
    page_size: 24,
  });

  const [alertFilters, setAlertFilters] = useState({
    search: '',
    status: 'open',
    severity: '',
    zone_id: '',
    sort_by: 'created_at',
    sort_dir: 'desc',
    page: 1,
    page_size: 10,
  });

  const [historyFilters, setHistoryFilters] = useState({
    ...defaultHistoryWindow(),
    page: 1,
    page_size: 12,
    sort_dir: 'desc',
  });

  const queryString = (obj: Record<string, string | number>) =>
    Object.entries(obj)
      .filter(([, value]) => value !== '')
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&');

  async function loadMeta(userId: string) {
    const [meRes, zonesRes] = await Promise.all([
      api<Me>('/api/meta/me', {}, userId),
      api<Zone[]>('/api/sensors/meta/zones/list', {}, userId),
    ]);
    setMe(meRes);
    setZones(zonesRes);
  }

  async function loadSensors(userId: string) {
    const res = await api<SensorResponse>(
      `/api/sensors?${queryString(sensorFilters)}`,
      {},
      userId
    );
    setSensorResponse(res);
    if (!selectedSensor && res.data[0]) setSelectedSensor(res.data[0].sensor_key);
    if (selectedSensor && !res.data.find((s) => s.sensor_key === selectedSensor) && res.data[0])
      setSelectedSensor(res.data[0].sensor_key);
  }

  async function loadAlerts(userId: string) {
    const res = await api<PagedResponse<Alert>>(
      `/api/alerts?${queryString(alertFilters)}`,
      {},
      userId
    );
    setAlertsResponse(res);
  }

  async function loadHistory(userId: string, sensorKey: string) {
    if (!sensorKey) return;
    const res = await api<PagedResponse<HistoryRow>>(
      `/api/sensors/${sensorKey}/history?${queryString(historyFilters)}`,
      {},
      userId
    );
    setHistoryResponse(res);
  }

  useEffect(() => {
    if (!activeUser) return;
    loadMeta(activeUser.id)
      .then(async () => {
        await Promise.all([loadSensors(activeUser.id), loadAlerts(activeUser.id)]);
      })
      .catch((err) => setError(err.message));
  }, [activeUser?.id]);

  useEffect(() => {
    if (!activeUser) return;
    loadSensors(activeUser.id).catch((err) => setError(err.message));
  }, [activeUser?.id, sensorFilters]);

  useEffect(() => {
    if (!activeUser) return;
    loadAlerts(activeUser.id).catch((err) => setError(err.message));
  }, [activeUser?.id, alertFilters]);

  useEffect(() => {
    if (!activeUser || !selectedSensor) return;
    loadHistory(activeUser.id, selectedSensor).catch((err) => setError(err.message));
  }, [activeUser?.id, selectedSensor, historyFilters]);

  useSocket(
    { role: me?.role, zoneIds: me?.zoneIds },
    {
      'sensor.state.changed': (payload: any) => {
        setSensorResponse((current) => {
          if (!current) return current;
          return {
            ...current,
            data: current.data.map((sensor) =>
              sensor.id === payload.sensorId
                ? { ...sensor, status: payload.status, last_seen_at: payload.lastSeenAt }
                : sensor
            ),
          };
        });
      },
      'alert.created': () => {
        if (!activeUser) return;
        loadAlerts(activeUser.id).catch(() => undefined);
        loadSensors(activeUser.id).catch(() => undefined);
      },
    }
  );

  const summary = useMemo(
    () =>
      sensorResponse?.summary || { healthy: 0, warning: 0, critical: 0, silent: 0 },
    [sensorResponse]
  );

  async function transitionAlert(id: string, nextStatus: 'acknowledged' | 'resolved') {
    if (!activeUser) return;
    await api(
      `/api/alerts/${id}/transition`,
      { method: 'POST', body: JSON.stringify({ to_status: nextStatus }) },
      activeUser.id
    );
    await Promise.all([loadAlerts(activeUser.id), loadSensors(activeUser.id)]);
  }

  const totalSensors =
    (summary.healthy || 0) + (summary.warning || 0) + (summary.critical || 0) + (summary.silent || 0);

  return (
    <div className="min-h-screen bg-[#060e1a] text-slate-200 antialiased">
    
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(6,182,212,0.07),transparent_50%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,rgba(59,130,246,0.05),transparent_50%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(15,23,42,0.3)_1px,transparent_1px),linear-gradient(90deg,rgba(15,23,42,0.3)_1px,transparent_1px)] bg-[size:64px_64px]" />
      </div>

      <div className="relative mx-auto max-w-[1640px] px-4 py-5 sm:px-6 lg:px-8">
        
        <div className="overflow-hidden rounded-[28px] border border-slate-700/40 bg-slate-950/70 shadow-[0_32px_96px_rgba(0,0,0,0.5)] backdrop-blur-2xl">
        
          <div className="border-b border-slate-800/60 px-6 py-6">
            <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
              <div>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-cyan-500/20 bg-cyan-500/[0.06] px-3.5 py-1.5">
                  <svg className="h-3 w-3 text-cyan-400" viewBox="0 0 12 12" fill="currentColor">
                    <path d="M6 0L7.8 4.2L12 6L7.8 7.8L6 12L4.2 7.8L0 6L4.2 4.2L6 0Z" />
                  </svg>
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.3em] text-cyan-300">
                    GridWatch Control Center
                  </span>
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  Real-time infrastructure anomaly operations console
                </h1>
                <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-slate-500">
                  Push-based sensor visibility, zone-scoped alert management, suppression control,
                  and paginated history views for operator workflows.
                </p>
              </div>

              <div className="flex items-end gap-3">
                <div>
                  <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
                    Active operator
                  </label>
                  <ToolbarSelect
                    value={activeUser?.id || ''}
                    onChange={(e) => setActiveUserId(e.target.value)}
                  >
                    {seedUsers.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name} · {user.role}
                      </option>
                    ))}
                  </ToolbarSelect>
                </div>
                <div className="flex h-10 items-center gap-2.5 rounded-xl border border-slate-700/60 bg-slate-900/60 px-4">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-bold text-cyan-400">
                    {me?.name?.charAt(0) || '?'}
                  </div>
                  <span className="text-[13px] text-slate-300">
                    {me ? `${me.name}` : 'Loading...'}
                  </span>
                  <Badge value={me?.role || 'loading'} />
                </div>
              </div>
            </div>
          </div>

          <div className="px-6 py-6">
            {error && (
              <div className="mb-6 flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-5 py-4">
                <svg className="h-5 w-5 shrink-0 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span className="text-sm text-rose-200">{error}</span>
              </div>
            )}

          
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                title="Healthy"
                value={summary.healthy || 0}
                tone="healthy"
                icon={
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                }
              />
              <StatCard
                title="Warning"
                value={summary.warning || 0}
                tone="warning"
                icon={
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                  </svg>
                }
              />
              <StatCard
                title="Critical"
                value={summary.critical || 0}
                tone="critical"
                icon={
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 0v.008M15.362 5.214A8.959 8.959 0 0112 21a8.959 8.959 0 01-3.362-.786m6.724-15A8.966 8.966 0 0121 12a8.966 8.966 0 01-5.638 8.214M8.638 5.214A8.966 8.966 0 003 12a8.966 8.966 0 005.638 8.214" />
                  </svg>
                }
              />
              <StatCard
                title="Silent"
                value={summary.silent || 0}
                tone="silent"
                icon={
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                  </svg>
                }
              />
            </div>

          
            <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_1fr]">
            
              <Card title="Live sensor dashboard" accent="cyan">
                
                <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-4">
                  <ToolbarInput
                    placeholder="Search sensor, label, zone…"
                    value={sensorFilters.q}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, q: e.target.value, page: 1 }))
                    }
                  />
                  <ToolbarSelect
                    value={sensorFilters.status}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, status: e.target.value, page: 1 }))
                    }
                  >
                    <option value="">All statuses</option>
                    <option value="healthy">Healthy</option>
                    <option value="warning">Warning</option>
                    <option value="critical">Critical</option>
                    <option value="silent">Silent</option>
                  </ToolbarSelect>
                  <ToolbarSelect
                    value={sensorFilters.zone_id}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, zone_id: e.target.value, page: 1 }))
                    }
                  >
                    <option value="">All visible zones</option>
                    {zones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name}
                      </option>
                    ))}
                  </ToolbarSelect>
                  <ToolbarSelect
                    value={sensorFilters.suppressed}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, suppressed: e.target.value, page: 1 }))
                    }
                  >
                    <option value="">Suppression: all</option>
                    <option value="true">Suppressed only</option>
                    <option value="false">Active only</option>
                  </ToolbarSelect>
                </div>

                <div className="mt-2.5 grid gap-2.5 md:grid-cols-3">
                  <ToolbarSelect
                    value={sensorFilters.sort_by}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, sort_by: e.target.value }))
                    }
                  >
                    <option value="sensor_key">Sort: Sensor key</option>
                    <option value="zone_name">Sort: Zone</option>
                    <option value="status">Sort: Status</option>
                    <option value="last_seen_at">Sort: Last seen</option>
                  </ToolbarSelect>
                  <ToolbarSelect
                    value={sensorFilters.sort_dir}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({ ...prev, sort_dir: e.target.value }))
                    }
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </ToolbarSelect>
                  <ToolbarSelect
                    value={String(sensorFilters.page_size)}
                    onChange={(e) =>
                      setSensorFilters((prev) => ({
                        ...prev,
                        page_size: Number(e.target.value),
                        page: 1,
                      }))
                    }
                  >
                    <option value="12">12 per page</option>
                    <option value="24">24 per page</option>
                    <option value="48">48 per page</option>
                    <option value="100">100 per page</option>
                  </ToolbarSelect>
                </div>

                
                <div className="mt-4 flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <span className="text-[13px] text-slate-500">
                      <span className="font-semibold text-white">{sensorResponse?.total || 0}</span>{' '}
                      sensors
                    </span>
                  
                    {totalSensors > 0 && (
                      <div className="flex h-1.5 w-32 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="bg-emerald-500 transition-all duration-500"
                          style={{ width: `${((summary.healthy || 0) / totalSensors) * 100}%` }}
                        />
                        <div
                          className="bg-amber-500 transition-all duration-500"
                          style={{ width: `${((summary.warning || 0) / totalSensors) * 100}%` }}
                        />
                        <div
                          className="bg-rose-500 transition-all duration-500"
                          style={{ width: `${((summary.critical || 0) / totalSensors) * 100}%` }}
                        />
                        <div
                          className="bg-violet-500 transition-all duration-500"
                          style={{ width: `${((summary.silent || 0) / totalSensors) * 100}%` }}
                        />
                      </div>
                    )}
                  </div>
                  <LivePulse />
                </div>

                
                <div className="mt-4 grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
                  {sensorResponse?.data.map((sensor) => {
                    const isSelected = selectedSensor === sensor.sensor_key;
                    return (
                      <button
                        key={sensor.id}
                        onClick={() => setSelectedSensor(sensor.sensor_key)}
                        className={`group/card relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200 ${
                          isSelected
                            ? 'border-cyan-500/50 bg-cyan-500/[0.06] shadow-[0_0_20px_rgba(6,182,212,0.1)]'
                            : 'border-slate-800/60 bg-slate-900/40 hover:border-slate-700 hover:bg-slate-900/60'
                        }`}
                      >
                        {isSelected && (
                          <div className="absolute left-0 top-0 h-full w-[3px] bg-gradient-to-b from-cyan-400 to-blue-500" />
                        )}

                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[14px] font-bold tracking-wide text-white">
                              {sensor.sensor_key}
                            </div>
                            <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
                              {sensor.zone_name}
                            </div>
                          </div>
                          <Badge value={sensor.status} />
                        </div>

                        <div className="mt-3 text-[13px] leading-snug text-slate-400">
                          {sensor.label}
                        </div>

                        <div className="mt-3 flex items-center justify-between">
                          <span className="text-[11px] text-slate-600">
                            {timeAgo(sensor.last_seen_at)}
                          </span>
                          {sensor.suppressed && <Badge value="suppressed" />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4">
                  <Pager
                    page={sensorResponse?.page || 1}
                    totalPages={sensorResponse?.totalPages || 1}
                    onChange={(next) => setSensorFilters((prev) => ({ ...prev, page: next }))}
                  />
                </div>
              </Card>

              <Card title="Alert operations panel" accent="amber">
                <div className="grid gap-2.5">
                  <ToolbarInput
                    placeholder="Search by sensor, zone, assignee…"
                    value={alertFilters.search}
                    onChange={(e) =>
                      setAlertFilters((prev) => ({ ...prev, search: e.target.value, page: 1 }))
                    }
                  />
                  <div className="grid gap-2.5 md:grid-cols-2">
                    <ToolbarSelect
                      value={alertFilters.status}
                      onChange={(e) =>
                        setAlertFilters((prev) => ({ ...prev, status: e.target.value, page: 1 }))
                      }
                    >
                      <option value="">All statuses</option>
                      <option value="open">Open</option>
                      <option value="acknowledged">Acknowledged</option>
                      <option value="resolved">Resolved</option>
                    </ToolbarSelect>
                    <ToolbarSelect
                      value={alertFilters.severity}
                      onChange={(e) =>
                        setAlertFilters((prev) => ({ ...prev, severity: e.target.value, page: 1 }))
                      }
                    >
                      <option value="">All severities</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical</option>
                    </ToolbarSelect>
                  </div>
                  <div className="grid gap-2.5 md:grid-cols-3">
                    <ToolbarSelect
                      value={alertFilters.zone_id}
                      onChange={(e) =>
                        setAlertFilters((prev) => ({ ...prev, zone_id: e.target.value, page: 1 }))
                      }
                    >
                      <option value="">All visible zones</option>
                      {zones.map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.name}
                        </option>
                      ))}
                    </ToolbarSelect>
                    <ToolbarSelect
                      value={alertFilters.sort_by}
                      onChange={(e) =>
                        setAlertFilters((prev) => ({ ...prev, sort_by: e.target.value }))
                      }
                    >
                      <option value="created_at">Sort: Created at</option>
                      <option value="severity">Sort: Severity</option>
                      <option value="status">Sort: Status</option>
                      <option value="sensor_key">Sort: Sensor key</option>
                      <option value="zone_name">Sort: Zone</option>
                    </ToolbarSelect>
                    <ToolbarSelect
                      value={alertFilters.sort_dir}
                      onChange={(e) =>
                        setAlertFilters((prev) => ({ ...prev, sort_dir: e.target.value }))
                      }
                    >
                      <option value="desc">Newest first</option>
                      <option value="asc">Oldest first</option>
                    </ToolbarSelect>
                  </div>
                </div>

                <div className="mt-4 space-y-2.5">
                  {alertsResponse?.data.map((alert) => (
                    <div
                      key={alert.id}
                      className="group relative overflow-hidden rounded-2xl border border-slate-800/60 bg-slate-900/40 transition-all duration-200 hover:border-slate-700"
                    >
                    
                      <div
                        className={`absolute left-0 top-0 h-full w-[3px] ${
                          alert.severity === 'critical'
                            ? 'bg-gradient-to-b from-rose-400 to-rose-600'
                            : 'bg-gradient-to-b from-amber-400 to-amber-600'
                        }`}
                      />

                      <div className="p-4 pl-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[14px] font-bold text-white">
                              {alert.sensor_key}
                            </div>
                            <div className="mt-0.5 text-[13px] text-slate-400">
                              {alert.sensor_label}
                            </div>
                            <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
                              {alert.zone_name}
                            </div>
                          </div>
                          <div className="flex flex-shrink-0 flex-wrap gap-1.5">
                            <Badge value={alert.severity} />
                            <Badge value={alert.status} />
                          </div>
                        </div>

                        <div className="mt-3 flex items-center gap-4 text-[12px] text-slate-500">
                          <div className="flex items-center gap-1.5">
                            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0" />
                            </svg>
                            {alert.assigned_name || 'Unassigned'}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            {new Date(alert.created_at).toLocaleString()}
                          </div>
                        </div>

                        <div className="mt-3 flex gap-2">
                          {alert.status === 'open' && (
                            <button
                              onClick={() => transitionAlert(alert.id, 'acknowledged')}
                              className="flex items-center gap-1.5 rounded-lg bg-amber-500/90 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-950 shadow-[0_2px_8px_rgba(245,158,11,0.25)] transition-all duration-200 hover:bg-amber-400 hover:shadow-[0_4px_12px_rgba(245,158,11,0.35)]"
                            >
                              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                              </svg>
                              Acknowledge
                            </button>
                          )}
                          {alert.status !== 'resolved' && (
                            <button
                              onClick={() => transitionAlert(alert.id, 'resolved')}
                              className="flex items-center gap-1.5 rounded-lg bg-emerald-500/90 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-950 shadow-[0_2px_8px_rgba(16,185,129,0.25)] transition-all duration-200 hover:bg-emerald-400 hover:shadow-[0_4px_12px_rgba(16,185,129,0.35)]"
                            >
                              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              Resolve
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-4">
                  <Pager
                    page={alertsResponse?.page || 1}
                    totalPages={alertsResponse?.totalPages || 1}
                    onChange={(next) => setAlertFilters((prev) => ({ ...prev, page: next }))}
                  />
                </div>
              </Card>
            </div>

          
            <div className="mt-6 grid gap-6 xl:grid-cols-[1.25fr_0.85fr]">
            
              <Card
                title={`Sensor detail · ${selectedSensor || 'Select a sensor'}`}
                accent="emerald"
              >
                <div className="grid gap-2.5 md:grid-cols-4">
                  <ToolbarInput
                    type="datetime-local"
                    value={historyFilters.from.slice(0, 16)}
                    onChange={(e) =>
                      setHistoryFilters((prev) => ({
                        ...prev,
                        from: new Date(e.target.value).toISOString(),
                        page: 1,
                      }))
                    }
                  />
                  <ToolbarInput
                    type="datetime-local"
                    value={historyFilters.to.slice(0, 16)}
                    onChange={(e) =>
                      setHistoryFilters((prev) => ({
                        ...prev,
                        to: new Date(e.target.value).toISOString(),
                        page: 1,
                      }))
                    }
                  />
                  <ToolbarSelect
                    value={historyFilters.sort_dir}
                    onChange={(e) =>
                      setHistoryFilters((prev) => ({ ...prev, sort_dir: e.target.value, page: 1 }))
                    }
                  >
                    <option value="desc">Latest first</option>
                    <option value="asc">Oldest first</option>
                  </ToolbarSelect>
                  <ToolbarSelect
                    value={String(historyFilters.page_size)}
                    onChange={(e) =>
                      setHistoryFilters((prev) => ({
                        ...prev,
                        page_size: Number(e.target.value),
                        page: 1,
                      }))
                    }
                  >
                    <option value="12">12 per page</option>
                    <option value="25">25 per page</option>
                    <option value="50">50 per page</option>
                    <option value="100">100 per page</option>
                  </ToolbarSelect>
                </div>

                <div className="mt-4 overflow-hidden rounded-2xl border border-slate-800/60">
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-slate-800/60 bg-slate-900/80">
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Timestamp
                          </th>
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Voltage
                          </th>
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Current
                          </th>
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Temp
                          </th>
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Status
                          </th>
                          <th className="px-4 py-3 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                            Anomalies
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyResponse?.data.map((row) => (
                          <tr
                            key={row.id}
                            className={`border-t border-slate-800/40 transition-colors duration-150 hover:bg-slate-800/30 ${
                              row.triggered_anomaly ? 'bg-rose-500/[0.03]' : ''
                            }`}
                          >
                            <td className="px-4 py-3 tabular-nums text-slate-400">
                              {new Date(row.reading_timestamp).toLocaleString()}
                            </td>
                            <td className="px-4 py-3 tabular-nums font-medium text-slate-300">
                              {row.voltage}
                            </td>
                            <td className="px-4 py-3 tabular-nums font-medium text-slate-300">
                              {row.current}
                            </td>
                            <td className="px-4 py-3 tabular-nums font-medium text-slate-300">
                              {row.temperature}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  row.status_code === 'OK'
                                    ? 'bg-emerald-500/10 text-emerald-400'
                                    : 'bg-rose-500/10 text-rose-400'
                                }`}
                              >
                                {row.status_code}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              {row.anomalies.length ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {row.anomalies.map((item, index) => (
                                    <span
                                      key={`${row.id}-${index}`}
                                      className="rounded-md border border-rose-500/20 bg-rose-500/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-300"
                                      title={item.message}
                                    >
                                      {item.rule_type}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-600">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mt-4">
                  <Pager
                    page={historyResponse?.page || 1}
                    totalPages={historyResponse?.totalPages || 1}
                    onChange={(next) => setHistoryFilters((prev) => ({ ...prev, page: next }))}
                  />
                </div>
              </Card>

            
              <Card title="Suppression control" accent="rose">
                <SuppressionForm
                  sensorKey={selectedSensor}
                  userId={activeUser?.id}
                  onCreated={() => {
                    if (!activeUser) return;
                    loadSensors(activeUser.id).catch(() => undefined);
                    loadAlerts(activeUser.id).catch(() => undefined);
                  }}
                />
              </Card>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between px-2 text-[11px] text-slate-700">
          <span>GridWatch v2.0 · Control Center</span>
          <span>© 2026 GridWatch Systems</span>
        </div>
      </div>
    </div>
  );
}

function SuppressionForm({
  sensorKey,
  userId,
  onCreated,
}: {
  sensorKey: string;
  userId?: string;
  onCreated: () => void;
}) {
  const [reason, setReason] = useState('Planned maintenance');
  const [startTime, setStartTime] = useState(new Date().toISOString().slice(0, 16));
  const [endTime, setEndTime] = useState(
    new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 16)
  );
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!userId || !sensorKey) return;
    setIsSubmitting(true);

    try {
      await api(
        '/api/suppressions',
        {
          method: 'POST',
          body: JSON.stringify({
            sensor_key: sensorKey,
            start_time: new Date(startTime).toISOString(),
            end_time: new Date(endTime).toISOString(),
            reason,
          }),
        },
        userId
      );
      setMessage(`Suppression created for ${sensorKey}`);
      onCreated();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
          Target sensor
        </label>
        <div className="flex h-10 items-center rounded-xl border border-slate-700/60 bg-slate-900/60 px-3.5 text-[13px] font-semibold text-cyan-300">
          <svg className="mr-2 h-3.5 w-3.5 text-cyan-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.348 14.651a3.75 3.75 0 010-5.303m5.304 0a3.75 3.75 0 010 5.303m-7.425 2.122a6.75 6.75 0 010-9.546m9.546 0a6.75 6.75 0 010 9.546M5.106 18.894c-3.808-3.808-3.808-9.98 0-13.789m13.788 0c3.808 3.808 3.808 9.981 0 13.79M12 12h.008v.007H12V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
          </svg>
          {sensorKey || 'No sensor selected'}
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
          Reason
        </label>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="h-10 w-full rounded-xl border border-slate-700/60 bg-slate-900/80 px-3.5 text-[13px] text-slate-300 outline-none transition-all duration-200 hover:border-slate-600 focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20"
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
            Start time
          </label>
          <input
            type="datetime-local"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-700/60 bg-slate-900/80 px-3.5 text-[13px] text-slate-300 outline-none transition-all duration-200 hover:border-slate-600 focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.25em] text-slate-600">
            End time
          </label>
          <input
            type="datetime-local"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-700/60 bg-slate-900/80 px-3.5 text-[13px] text-slate-300 outline-none transition-all duration-200 hover:border-slate-600 focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20"
          />
        </div>
      </div>

      <button
        onClick={(e) => submit(e as any)}
        disabled={isSubmitting || !sensorKey}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 px-4 py-3 text-[12px] font-bold uppercase tracking-[0.15em] text-white shadow-[0_4px_16px_rgba(6,182,212,0.3)] transition-all duration-200 hover:shadow-[0_8px_24px_rgba(6,182,212,0.4)] disabled:opacity-40 disabled:shadow-none"
      >
        {isSubmitting ? (
          <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        )}
        Create suppression window
      </button>

      {message && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] p-3 text-[13px] text-emerald-300">
          <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {message}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <UserProvider>
      <Dashboard />
    </UserProvider>
  );
}