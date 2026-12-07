import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { AttendanceReport, ClubState, DrawReport, DrawSession, ReportPlayer, ReportSession, SessionType } from '../../../shared/types';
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

type ReportKind = 'attendance' | 'draws';

/** Attendance (who comes, how often, who has stopped coming) and how the draws are going against the brief's targets. */
export function Reports({ state }: { state: ClubState }) {
  const [kind, setKind] = useState<ReportKind>('attendance');
  const [period, setPeriod] = useState<PeriodKey>('3m');
  const [typeId, setTypeId] = useState<string | null>(null);
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [draws, setDraws] = useState<DrawReport | null>(null);
  const [loading, setLoading] = useState(false);

  const to = today();
  const days = PERIODS.find((p) => p.key === period)!.days;
  const from = days === null ? '2000-01-01' : daysBefore(to, days - 1);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const load =
      kind === 'draws'
        ? attempt(() => api.drawReport(from, to, typeId)).then((r) => live && r && setDraws(r))
        : attempt(() => api.attendanceReport(from, to, typeId)).then((r) => live && r && setReport(r));
    void load.then(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // A session ending changes the numbers, so reload when the session does.
  }, [kind, from, to, typeId, state.session?.id]);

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
      <div className="report-tabs" role="tablist" aria-label="Reports">
        {(
          [
            ['attendance', 'Attendance'],
            ['draws', 'How the draws are going'],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={kind === key} className={`report-tab ${kind === key ? 'on' : ''}`} onClick={() => setKind(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="reports-bar">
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
        {kind === 'attendance' && (
          <>
            <button type="button" className="btn" disabled={!report || report.sessions.length === 0} onClick={() => void save('players')}>
              Save player totals…
            </button>
            <button type="button" className="btn ghost" disabled={!report || report.sessions.length === 0} onClick={() => void save('check-ins')}>
              Save every check-in…
            </button>
          </>
        )}
      </div>

      {kind === 'draws' && draws && (
        <div className={loading ? 'reports-body loading' : 'reports-body'}>
          {draws.sessions.length === 0 ? (
            <div className="empty">
              <h2>No sessions yet</h2>
              <div>The draws are measured here once a session has ended.</div>
            </div>
          ) : (
            <DrawsBody sessions={draws.sessions} typeName={typeName} />
          )}
        </div>
      )}

      {kind === 'attendance' && report && (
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

/** The brief's target for players saying their games were "just right". */
const JUST_RIGHT_TARGET = 80;
/** The brief's target for the time from the bell to the next draw, in seconds. */
const BELL_TARGET = 120;

const answered = (s: DrawSession) => s.feedback['too-easy'] + s.feedback['just-right'] + s.feedback['too-hard'];
const justRight = (s: DrawSession) => (answered(s) > 0 ? Math.round((100 * s.feedback['just-right']) / answered(s)) : null);
const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};
const duration = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m === 0 ? `${s} s` : s === 0 ? `${m} min` : `${m} min ${s} s`;
};
const percent = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;

type Status = 'met' | 'missed' | 'none';
interface Measure {
  label: string;
  value: string;
  note: string;
  target: string;
  status: Status;
}

/** How the draws went over the period, measured against the targets in the product brief. */
function DrawsBody({ sessions, typeName }: { sessions: DrawSession[]; typeName: (id: string) => string }) {
  const total = (f: (s: DrawSession) => number) => sessions.reduce((n, s) => n + f(s), 0);
  const times = sessions.flatMap((s) => s.bellToDraw);
  const typical = median(times);
  const rounds = total((s) => s.rounds);
  const swaps = total((s) => s.swaps);
  const partnerships = total((s) => s.partnerships);
  const repeats = total((s) => s.repeatPartners);
  const recent = total((s) => s.recentRepeats);
  const sitOuts = total((s) => s.sitOuts);
  const unfair = total((s) => s.unfairSitOuts);
  const courts = total((s) => s.courts);
  const lopsided = total((s) => s.lopsidedCourts);
  const inARow = total((s) => s.poorInARow);
  const said = total(answered);
  const right = total((s) => s.feedback['just-right']);
  const met = (ok: boolean): Status => (ok ? 'met' : 'missed');

  const measures: Measure[] = [
    typical === null
      ? { label: 'Bell to next draw', value: '–', note: 'No rounds ended with the bell yet', target: 'under 2 minutes', status: 'none' }
      : {
          label: 'Bell to next draw',
          value: duration(typical),
          note: `typical; ${times.filter((t) => t < BELL_TARGET).length} of ${times.length} within 2 minutes`,
          target: 'under 2 minutes',
          status: met(typical < BELL_TARGET),
        },
    rounds === 0
      ? { label: 'Changes by hand', value: '–', note: 'No rounds yet', target: '0 to 2 a round', status: 'none' }
      : {
          label: 'Changes by hand',
          value: (swaps / rounds).toFixed(1),
          note: `a round; ${swaps} in ${rounds} rounds`,
          target: '0 to 2 a round',
          status: met(swaps / rounds <= 2),
        },
    partnerships === 0
      ? { label: 'Same partners twice in a session', value: '–', note: 'No doubles yet', target: 'none', status: 'none' }
      : { label: 'Same partners twice in a session', value: String(repeats), note: `of ${partnerships} partnerships`, target: 'none', status: met(repeats === 0) },
    partnerships === 0
      ? { label: 'Partners from the last 2 weeks', value: '–', note: 'No doubles yet', target: 'rare, under 1 in 10', status: 'none' }
      : {
          label: 'Partners from the last 2 weeks',
          value: percent(recent, partnerships),
          note: `${recent} of ${partnerships} partnerships`,
          target: 'rare, under 1 in 10',
          status: met(recent * 10 < partnerships),
        },
    rounds === 0
      ? { label: 'Sat out twice too soon', value: '–', note: 'No rounds yet', target: 'nobody', status: 'none' }
      : {
          label: 'Sat out twice too soon',
          value: String(unfair),
          note: sitOuts === 0 ? 'Nobody sat out' : `of ${sitOuts} sit-outs`,
          target: 'nobody',
          status: met(unfair === 0),
        },
    courts === 0
      ? { label: 'Two poor games in a row', value: '–', note: 'No games yet', target: 'nobody', status: 'none' }
      : {
          label: 'Two poor games in a row',
          value: String(inARow),
          note: `${lopsided} lopsided ${lopsided === 1 ? 'game' : 'games'} of ${courts}`,
          target: 'nobody',
          status: met(inARow === 0),
        },
    said === 0
      ? { label: 'Games "just right"', value: '–', note: 'Nobody has said yet', target: '80% or more', status: 'none' }
      : {
          label: 'Games "just right"',
          value: percent(right, said),
          note: `of ${said} who said at check-out`,
          target: '80% or more',
          status: met((100 * right) / said >= JUST_RIGHT_TARGET),
        },
  ];

  return (
    <>
      <p className="muted draws-intro">
        {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'} against the targets in the product brief, which are proposals for the committee to
        confirm.
      </p>
      <div className="measures">
        {measures.map((m) => (
          <div key={m.label} className={`kpi measure ${m.status}`}>
            <div className="kpi-label">{m.label}</div>
            <div className="kpi-value">{m.value}</div>
            <div className="kpi-note">{m.note}</div>
            <div className="measure-foot">
              <span>Target: {m.target}</span>
              {m.status === 'met' && (
                <span className="measure-status met">
                  <span aria-hidden="true">✓</span> On target
                </span>
              )}
              {m.status === 'missed' && (
                <span className="measure-status missed">
                  <span aria-hidden="true">!</span> Off target
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Games "just right", at each session</h2>
          <span className="target-key">
            <i aria-hidden="true" />
            Target, {JUST_RIGHT_TARGET}%
          </span>
        </div>
        <JustRightChart sessions={sessions} typeName={typeName} />
      </div>

      <div className="card">
        <h2>Every session</h2>
        <div className="table-scroll">
          <table className="plain">
            <thead>
              <tr>
                <th>Date</th>
                <th>Session</th>
                <th className="num">Rounds</th>
                <th className="num">Bell to draw</th>
                <th className="num">Changes by hand</th>
                <th className="num">Same partners</th>
                <th className="num">Partners from 2 weeks</th>
                <th className="num">Sat out too soon</th>
                <th className="num">Lopsided games</th>
                <th className="num">Just right</th>
              </tr>
            </thead>
            <tbody>
              {[...sessions].reverse().map((s) => {
                const bell = median(s.bellToDraw);
                const share = justRight(s);
                return (
                  <tr key={s.id}>
                    <td>{shortDate(s.date)}</td>
                    <td>{typeName(s.typeId)}</td>
                    <td className="num">{s.rounds}</td>
                    <td className="num">{bell === null ? '–' : duration(bell)}</td>
                    <td className="num">{s.swaps}</td>
                    <td className="num">{s.repeatPartners}</td>
                    <td className="num">{s.recentRepeats}</td>
                    <td className="num">{s.unfairSitOuts}</td>
                    <td className="num">{s.lopsidedCourts}</td>
                    <td className="num">{share === null ? '–' : `${share}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <details className="every-session">
          <summary>How these are measured</summary>
          <ul className="measured">
            <li>
              <strong>Bell to next draw:</strong> from the bell at the end of a round to the next draw going up. The first round of a session, and rounds the
              organiser ended by publishing early, have no bell to time from.
            </li>
            <li>
              <strong>Changes by hand:</strong> every swap, move or fix the organiser made to the suggested draw before publishing it.
            </li>
            <li>
              <strong>Same partners:</strong> a doubles pair who had already partnered earlier in the session. <strong>Partners from the last 2 weeks:</strong> a
              pair who had partnered at any session in the 14 days before.
            </li>
            <li>
              <strong>Sat out too soon:</strong> someone sitting out for a second time while a player who'd been there since the first round hadn't sat out yet.
            </li>
            <li>
              <strong>Lopsided games:</strong> a court where one side was 3.5 grade steps or more stronger (shown in red on the organiser's desk), on that
              night's grades. <strong>Two in a row:</strong> a player's next game after a lopsided one was lopsided too.
            </li>
            <li>
              <strong>Just right:</strong> how players answered "How were your games today?" when they checked out.
            </li>
          </ul>
        </details>
      </div>
    </>
  );
}

const SHARE_PAD = { top: 12, right: 8, bottom: 28, left: 44 };

/** A column per session, oldest first: the share of players who said their games were just right, against the target. */
function JustRightChart({ sessions, typeName }: { sessions: DrawSession[]; typeName: (id: string) => string }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);

  const ticks = [0, 20, 40, 60, 80, 100];
  const plotW = Math.max(0, width - SHARE_PAD.left - SHARE_PAD.right);
  const plotH = CHART_HEIGHT - SHARE_PAD.top - SHARE_PAD.bottom;
  const slot = sessions.length > 0 ? plotW / sessions.length : 0;
  const barW = Math.max(1, Math.min(24, slot - 2));
  const x = (i: number) => SHARE_PAD.left + i * slot + (slot - barW) / 2;
  const y = (v: number) => SHARE_PAD.top + plotH - (v / 100) * plotH;
  const every = Math.max(1, Math.ceil(sessions.length / Math.max(1, Math.floor(plotW / 70))));
  const shown = hover !== null ? sessions[hover] : undefined;
  const shownShare = shown ? justRight(shown) : null;

  return (
    <div className="turnout just-right" ref={box}>
      {width > 0 && (
        <svg width={width} height={CHART_HEIGHT} role="img" aria-label='Share of players saying their games were "just right", at each session' onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={SHARE_PAD.left} x2={width - SHARE_PAD.right} y1={y(t)} y2={y(t)} className="grid" />
              <text x={SHARE_PAD.left - 8} y={y(t) + 4} textAnchor="end" className="tick">
                {t}%
              </text>
            </g>
          ))}
          {sessions.map((s, i) => {
            const share = justRight(s);
            const h = share === null ? 0 : Math.max(0, y(0) - y(share));
            const r = Math.min(4, barW / 2, h);
            return (
              <g
                key={s.id}
                tabIndex={0}
                className={`column ${hover === i ? 'on' : ''}`}
                aria-label={`${shortDate(s.date)}, ${typeName(s.typeId)}: ${share === null ? 'nobody said' : `${share}% just right`}`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <rect x={SHARE_PAD.left + i * slot} y={SHARE_PAD.top} width={slot} height={plotH} fill="transparent" />
                {share !== null && h > 0 && (
                  <path
                    className="bar"
                    d={`M${x(i)},${y(0)} V${y(share) + r} Q${x(i)},${y(share)} ${x(i) + r},${y(share)} H${x(i) + barW - r} Q${x(i) + barW},${y(share)} ${x(i) + barW},${y(share) + r} V${y(0)} Z`}
                  />
                )}
                {i % every === 0 && (
                  <text x={x(i) + barW / 2} y={CHART_HEIGHT - 8} textAnchor="middle" className="tick">
                    {new Date(`${s.date}T12:00:00`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={SHARE_PAD.left} x2={width - SHARE_PAD.right} y1={y(0)} y2={y(0)} className="axis" />
          <line x1={SHARE_PAD.left} x2={width - SHARE_PAD.right} y1={y(JUST_RIGHT_TARGET)} y2={y(JUST_RIGHT_TARGET)} className="target" />
        </svg>
      )}
      {shown && hover !== null && (
        <div className="chart-tip" style={{ left: Math.min(width - 170, Math.max(0, x(hover) + barW / 2 - 85)), top: Math.max(0, y(shownShare ?? 0) - 92) }}>
          <strong>{shownShare === null ? 'Nobody said' : `${shownShare}% just right`}</strong>
          {shownShare !== null && (
            <span>
              {shown.feedback['too-easy']} too easy, {shown.feedback['too-hard']} too hard, of {answered(shown)}
            </span>
          )}
          <span className="muted">
            {shortDate(shown.date)} · {typeName(shown.typeId)}
          </span>
        </div>
      )}
    </div>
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
