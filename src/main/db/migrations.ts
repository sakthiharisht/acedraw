/**
 * Schema changes, applied in order. Never edit a migration that has shipped:
 * add a new one instead. PRAGMA user_version records how many have run.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE players (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    level REAL NOT NULL,
    provisional INTEGER NOT NULL DEFAULT 1,
    gender TEXT CHECK (gender IN ('male', 'female')),
    play_with_stronger INTEGER NOT NULL DEFAULT 1,
    play_with_weaker INTEGER NOT NULL DEFAULT 1,
    game_style TEXT NOT NULL DEFAULT 'either' CHECK (game_style IN ('competitive', 'social', 'either')),
    singles INTEGER NOT NULL DEFAULT 0,
    doubles_format TEXT NOT NULL DEFAULT 'any' CHECK (doubles_format IN ('any', 'mixed', 'same-gender')),
    wtn_doubles REAL,
    notes TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE courts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    available INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );

  CREATE TABLE attendance (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    checked_in_at TEXT NOT NULL,
    checked_out_at TEXT,
    feedback TEXT CHECK (feedback IN ('too-easy', 'just-right', 'too-hard')),
    PRIMARY KEY (session_id, player_id)
  );

  CREATE TABLE rounds (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    number INTEGER NOT NULL,
    published_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    ended_at TEXT,
    engine_draft TEXT NOT NULL,
    swaps INTEGER NOT NULL DEFAULT 0,
    UNIQUE (session_id, number)
  );

  CREATE TABLE matches (
    id TEXT PRIMARY KEY,
    round_id TEXT NOT NULL REFERENCES rounds(id),
    court_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('doubles', 'singles')),
    score TEXT
  );

  CREATE TABLE match_players (
    match_id TEXT NOT NULL REFERENCES matches(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    team INTEGER NOT NULL CHECK (team IN (0, 1)),
    PRIMARY KEY (match_id, player_id)
  );

  CREATE TABLE sit_outs (
    round_id TEXT NOT NULL REFERENCES rounds(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    PRIMARY KEY (round_id, player_id)
  );

  CREATE TABLE requests (
    id TEXT PRIMARY KEY,
    player_a TEXT NOT NULL REFERENCES players(id),
    player_b TEXT NOT NULL REFERENCES players(id),
    kind TEXT NOT NULL CHECK (kind IN ('partners', 'apart')),
    session_id TEXT REFERENCES sessions(id),
    created_at TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX rounds_by_session ON rounds(session_id, number);
  CREATE INDEX sessions_by_date ON sessions(date);
  CREATE INDEX matches_by_round ON matches(round_id);
  `,
  // Publishing a round and starting its timer are separate steps: players
  // walk to their courts first. Rounds from before this started at publish.
  // While started_at is NULL, ends_at holds nothing meaningful.
  `
  ALTER TABLE rounds ADD COLUMN started_at TEXT;
  UPDATE rounds SET started_at = published_at;
  `,
  // Suggestions for an organiser to approve, and a record of every grade change.
  `
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    reasons TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'dismissed')),
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE TABLE grade_changes (
    player_id TEXT NOT NULL REFERENCES players(id),
    from_level REAL NOT NULL,
    to_level REAL NOT NULL,
    reason TEXT NOT NULL,
    changed_at TEXT NOT NULL
  );

  CREATE INDEX suggestions_by_player ON suggestions(player_id, status);
  CREATE INDEX grade_changes_by_player ON grade_changes(player_id, changed_at);
  `,
  // Draw rules: keeping a player on one court for a session, and the note a
  // rule came from. Players' own words when they check out.
  `
  ALTER TABLE requests ADD COLUMN note TEXT;

  CREATE TABLE court_pins (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    court_id TEXT NOT NULL REFERENCES courts(id),
    session_id TEXT NOT NULL REFERENCES sessions(id),
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX court_pins_by_session ON court_pins(session_id);

  ALTER TABLE attendance ADD COLUMN comment TEXT;
  `,
  // Kinds of session (Scheduled Play, Juniors), juniors on the club list, and
  // what players tell the organisers away from check-out. Existing sessions
  // get the first kind when the app next opens (ClubRepo.ensureSessionTypes).
  `
  CREATE TABLE session_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    round_minutes INTEGER NOT NULL DEFAULT 20,
    who TEXT NOT NULL DEFAULT 'everyone' CHECK (who IN ('everyone', 'adults', 'juniors')),
    courts TEXT NOT NULL DEFAULT '[]',
    times TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );

  ALTER TABLE sessions ADD COLUMN type_id TEXT REFERENCES session_types(id);
  ALTER TABLE players ADD COLUMN junior INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    date TEXT NOT NULL,
    comment TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX comments_by_time ON comments(created_at);
  CREATE INDEX attendance_by_player ON attendance(player_id);
  `,
  // What a player wants different for one session ("Change for today"), and a
  // new player's answers to the starting questions (JSON).
  `
  CREATE TABLE day_preferences (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    preferences TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (session_id, player_id)
  );

  ALTER TABLE players ADD COLUMN starting_answers TEXT;
  `,
  // What each court is made of, for the boards. Avonhead's courts 1 to 4 are synthetic, 5 and 6 hard.
  `
  ALTER TABLE courts ADD COLUMN surface TEXT NOT NULL DEFAULT 'hard';
  UPDATE courts SET surface = 'synthetic' WHERE id IN ('court-1', 'court-2', 'court-3', 'court-4');
  `,
];
