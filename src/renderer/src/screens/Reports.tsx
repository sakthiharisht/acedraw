import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { AttendanceReport, ClubState, ReportPlayer, ReportSession, SessionType } from '../../../shared/types';
import { api } from '../api';
import { attempt, notify } from '../components/toast';
import { grade, playersById, shortDate } from '../format';

/** Chart colours for kinds of session, in a fixed order (checked for colour-blind readers). */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

const PERIODS = [
  { key: '4w', label: 'Last 4 weeks', days: 28 },
  { key: '3m', label: 'Last 3 months', days: 91 },
  { key: '12m', label: 'Last 12 months', days: 365 },
  { key: 'all', label: 'Everything', days: null },
] as const;
type PeriodKey = (typeof PERIODS)[number]['key'];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const daysBefore = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'long' });
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** Attendance: who comes, how often, and who has stopped coming. */
export function Reports({ state }: { state: ClubState }) {
  const [period, setPeriod] = useState<PeriodKey>('3m');
  const [typeId, setTypeId] = useState<string | null>(null);
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [loading, setLoading] = useState(false);

  const to = today();
  const days = PERIODS.find((p) => p.key === period)!.days;
  const from = days === null ? '2000-01-01' : daysBefore(to, days - 1);

  useEffect(() => {
    let live = true;
    setLoading(true);
    void attempt(() => api.attendanceReport(from, to, typeId)).then((r) => {
      if (live && r) setReport(r);
      if (live) setLoading(false);
    });
    return () => {
      live = false;
    };
    // A session ending changes the numbers, so reload when the session does.
  }, [from, to, typeId, state.session?.id]);

  const save = async (kind: 'check-ins' | 'players') => {
    const saved = await attempt(() => api.saveAttendance(kind, report?.sessions[0]?.date ?? from, to, typeId));
    if (saved) notify('Saved. It opens in Excel.', 'good');
  };

  // Every kind of session the club has had, removed ones included, keeps its colour.
  const types = useMemo(() => {
    const list: SessionType[] = [...state.sessionTypes];
    if (!list.some((t) => t.id === state.sessionType.id)) list.push(state.sessionType);
    return list;
  }, [state.sessionTypes, state.sessionType]);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? 'Earlier session';
  const colour = (id: string) => SERIES[Math.max(0, types.findIndex((t) => t.id === id)) % SERIES.length]!;

  return (
    <div className="reports">
      <div className="reports-bar">
        <h1>Attendance</h1>
        <div className="toggle-row">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={`toggle ${period === p.key ? 'on' : ''}`} onClick={() => setPeriod(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
        {state.sessionTypes.length > 1 && (
          <select className="input" value={typeId ?? ''} aria-label="Which sessions" onChange={(e) => setTypeId(e.target.value || null)}>
            <option value="">All sessions</option>
            {state.sessionTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button type="button" className="btn" disabled={!report || report.sessions.length === 0} onClick={() => void save('players')}>
          Save player totals…
        </button>
        <button type="button" className="btn ghost" disabled={!report || report.sessions.length === 0} onClick={() => void save('check-ins')}>
          Save every check-in…
        </button>
      </div>

      {report && (
        <div className={loading ? 'reports-body loading' : 'reports-body'}>
          {report.sessions.length === 0 ? (
            <div className="empty">
              <h2>No sessions yet</h2>
              <div>Attendance shows here once a session has ended.</div>
            </div>
          ) : (
            <ReportBody report={report} state={state} typeName={typeName} colour={colour} />
          )}
        </div>
      )}
    </div>
  );
}

function ReportBody({
  report,
  state,
  typeName,
  colour,
}: {
  report: AttendanceReport;
  state: ClubState;
  typeName: (id: string) => string;
  colour: (id: string) => string;
}) {
  const players = useMemo(() => playersById(state), [state]);
  const [show, setShow] = useState<'often' | 'new' | 'az'>('often');
  const sessions = report.sessions;
  const checkIns = sessions.reduce((n, s) => n + s.players, 0);
  const newPlayers = sessions.reduce((n, s) => n + s.newPlayers, 0);
  const name = (p: ReportPlayer) => players.get(p.playerId)?.name ?? 'A former member';

  const byDay = useMemo(() => {
    const groups = new Map<string, { day: string; typeId: string; counts: number[] }>();
    for (const s of sessions) {
      const key = `${new Date(`${s.date}T12:00:00`).getDay()}|${s.typeId}`;
      const g = groups.get(key) ?? { day: weekday(s.date), typeId: s.typeId, counts: [] };
      g.counts.push(s.players);
      groups.set(key, g);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => g);
  }, [sessions]);

  const listed =
    show === 'new'
      ? report.players.filter((p) => p.firstSeen >= report.from)
      : show === 'az'
        ? [...report.players].sort((a, b) => name(a).localeCompare(name(b)))
        : report.players;

  return (
    <>
      <div className="kpi-row">
        <Tile label="Sessions" value={String(sessions.length)} />
        <Tile label="Players per session" value={(checkIns / sessions.length).toFixed(1)} note="on average" />
        <Tile label="Different players" value={String(report.players.length)} />
        <Tile label="New players" value={String(newPlayers)} note="first session ever" />
      </div>

      <div className="card">
        <h2>Players at each session</h2>
        <TurnoutChart sessions={sessions} typeName={typeName} colour={colour} />
      </div>

      <div className="reports-columns">
        <div className="card">
          <h2>By day</h2>
          <table className="plain">
            <thead>
              <tr>
                <th>Session</th>
                <th className="num">Held</th>
                <th className="num">Average</th>
                <th className="num">Fewest</th>
                <th className="num">Most</th>
              </tr>
            </thead>
            <tbody>
              {byDay.map((g) => (
                <tr key={`${g.day}${g.typeId}`}>
                  <td>
                    {g.day} {typeName(g.typeId)}
                  </td>
                  <td className="num">{g.counts.length}</td>
                  <td className="num">{(g.counts.reduce((a, b) => a + b, 0) / g.counts.length).toFixed(1)}</td>
                  <td className="num">{Math.min(...g.counts)}</td>
                  <td className="num">{Math.max(...g.counts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="every-session">
            <summary>Every session</summary>
            <table className="plain">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Session</th>
                  <th className="num">Players</th>
                  <th className="num">New</th>
                </tr>
              </thead>
              <tbody>
                {[...sessions].reverse().map((s) => (
                  <tr key={s.id}>
                    <td>{shortDate(s.date)}</td>
                    <td>{typeName(s.typeId)}</td>
                    <td className="num">{s.players}</td>
                    <td className="num">{s.newPlayers || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>

        <div className="card">
          <h2>Not seen lately</h2>
          {report.missing.length === 0 ? (
            <p className="muted">Every regular has been in the last three weeks.</p>
          ) : (
            <>
              <p className="muted">Came 3 or more times in the 8 weeks before, but not in the last three weeks. A call might be welcome.</p>
              <ul className="missing">
                {report.missing.map((p) => (
                  <li key={p.playerId}>
                    <strong>{name(p)}</strong>
                    <span className="muted">
                      came {times(p.visits)}, last here {shortDate(p.lastSeen)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Who came</h2>
          <div className="toggle-row">
            {(
              [
                ['often', 'Most often'],
                ['new', `New (${report.players.filter((p) => p.firstSeen >= report.from).length})`],
                ['az', 'A to Z'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" className={`toggle ${show === key ? 'on' : ''}`} onClick={() => setShow(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <ul className="meter-list">
          {listed.map((p) => {
            const player = players.get(p.playerId);
            return (
              <li key={p.playerId}>
                <span className="meter-name">
                  {name(p)}
                  {player && <small>{grade(player.level)}</small>}
                </span>
                <span className="meter" role="img" aria-label={`${p.visits} of ${sessions.length} sessions`}>
                  <span style={{ width: `${(100 * p.visits) / sessions.length}%` }} />
                </span>
                <span className="meter-figure">
                  {p.visits} of {sessions.length}
                </span>
                <span className="muted meter-note">{p.firstSeen >= report.from ? `New, first came ${shortDate(p.firstSeen)}` : `Last here ${shortDate(p.lastSeen)}`}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {note && <div className="kpi-note">{note}</div>}
    </div>
  );
}

const CHART_HEIGHT = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 34 };

/** A column per session, oldest first, coloured by kind of session. Hover or focus a column for its numbers. */
function TurnoutChart({ sessions, typeName, colour }: { sessions: ReportSession[]; typeName: (id: string) => string; colour: (id: string) => string }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);

  const kinds = [...new Set(sessions.map((s) => s.typeId))];
  const max = Math.max(4, ...sessions.map((s) => s.players));
  const step = max <= 8 ? 2 : max <= 20 ? 5 : max <= 50 ? 10 : 20;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;
  const slot = sessions.length > 0 ? plotW / sessions.length : 0;
  const barW = Math.max(1, Math.min(24, slot - 2));
  const x = (i: number) => PAD.left + i * slot + (slot - barW) / 2;
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  // About eight dates along the bottom, never crowded.
  const every = Math.max(1, Math.ceil(sessions.length / Math.max(1, Math.floor(plotW / 70))));
  const shown = hover !== null ? sessions[hover] : undefined;

  return (
    <div className="turnout" ref={box}>
      {kinds.length > 1 && (
        <div className="legend">
          {kinds.map((k) => (
            <span key={k}>
              <i style={{ background: colour(k) }} />
              {typeName(k)}
            </span>
          ))}
        </div>
      )}
      {width > 0 && (
        <svg width={width} height={CHART_HEIGHT} role="img" aria-label="Players at each session" onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
              <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="tick">
                {t}
              </text>
            </g>
          ))}
          {sessions.map((s, i) => {
            const h = Math.max(0, y(0) - y(s.players));
            const r = Math.min(4, barW / 2, h);
            return (
              <g
                key={s.id}
                tabIndex={0}
                className={`column ${hover === i ? 'on' : ''}`}
                aria-label={`${shortDate(s.date)}, ${typeName(s.typeId)}: ${s.players} players`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <rect x={PAD.left + i * slot} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {/* Rounded at the top, square on the baseline. */}
                <path
                  d={`M${x(i)},${y(0)} V${y(s.players) + r} Q${x(i)},${y(s.players)} ${x(i) + r},${y(s.players)} H${x(i) + barW - r} Q${x(i) + barW},${y(s.players)} ${x(i) + barW},${y(s.players) + r} V${y(0)} Z`}
                  fill={colour(s.typeId)}
                />
                {i % every === 0 && (
                  <text x={x(i) + barW / 2} y={CHART_HEIGHT - 8} textAnchor="middle" className="tick">
                    {new Date(`${s.date}T12:00:00`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} className="axis" />
        </svg>
      )}
      {shown && hover !== null && (
        <div className="chart-tip" style={{ left: Math.min(width - 170, Math.max(0, x(hover) + barW / 2 - 85)), top: Math.max(0, y(shown.players) - 64) }}>
          <strong>{shown.players} players</strong>
          {shown.newPlayers > 0 && <span>{shown.newPlayers} new</span>}
          <span className="muted">
            <i style={{ background: colour(shown.typeId) }} />
            {shortDate(shown.date)} · {typeName(shown.typeId)}
          </span>
        </div>
      )}
    </div>
  );
}

function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
