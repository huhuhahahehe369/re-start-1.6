const DATABASE_KEY = "restart-data-v1";

const LEGACY_TIMER_KEY = "restart-m02-timer";
const LEGACY_TIMER_SETTINGS_KEY = "restart-timer-settings";
const LEGACY_THEME_KEY = "restart-theme";

const DATABASE_VERSION = 1;

const VALID_GOAL_METRICS = [
    "study_hours",
    "sleep_hours",
    "focus_sessions",
    "subject_hours"
];

const VALID_GOAL_PERIODS = [
    "daily",
    "weekly",
    "monthly"
];

// ==========================================
// DATE & VALIDATION
// ==========================================

function getTodayKey() {
    const now = new Date();

    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function isValidDateKey(value) {
    return (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value)
    );
}

function isValidTime(value) {
    return (
        typeof value === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    );
}

function safeNumber(value, fallback = 0) {
    const number = Number(value);

    return Number.isFinite(number) && number >= 0
        ? Math.floor(number)
        : fallback;
}

function createId(prefix) {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }

    return `${prefix}-${Date.now()}-${Math.random()
        .toString(16)
        .slice(2)}`;
}

// ==========================================
// DEFAULT DATABASE
// ==========================================

function createEmptyDay(date) {
    return {
        date,
        studySeconds: {},
        breakSeconds: 0,
        completedSessions: 0,
        sessions: []
    };
}

function createDefaultDatabase() {
    const now = new Date().toISOString();

    return {
        schemaVersion: DATABASE_VERSION,

        meta: {
            createdAt: now,
            updatedAt: now
        },

        settings: {
            theme: "dark",
            language: "en",

            timer: {
                focusMinutes: 45,
                breakMinutes: 10
            }
        },

        study: {
            days: {}
        },

        play: {
            games: [],
            sessions: [],
            activeSession: null
        },

        sleep: {
            records: [],

            schedule: {
                enabled: false,
                bedtime: "23:00",
                wakeTime: "07:00"
            }
        },

        journal: [],
        goals: []
    };
}

// ==========================================
// STUDY DATA NORMALIZATION
// ==========================================

function normalizeSession(session, date, index) {
    if (!session || typeof session !== "object") {
        return null;
    }

    const seconds = safeNumber(session.seconds);

    if (seconds <= 0) {
        return null;
    }

    return {
        id: session.id || `${date}-session-${index}`,

        type: session.type === "break"
            ? "break"
            : "focus",

        subject:
            typeof session.subject === "string"
                ? session.subject
                : "",

        seconds,

        startedAt:
            typeof session.startedAt === "string"
                ? session.startedAt
                : null,

        endedAt:
            typeof session.endedAt === "string"
                ? session.endedAt
                : null,

        status:
            session.status === "stopped"
                ? "stopped"
                : "completed"
    };
}

function normalizeDay(date, rawDay) {
    const day = createEmptyDay(date);

    if (!rawDay || typeof rawDay !== "object") {
        return day;
    }

    if (
        rawDay.studySeconds &&
        typeof rawDay.studySeconds === "object"
    ) {
        for (const [subject, seconds] of Object.entries(
            rawDay.studySeconds
        )) {
            if (!subject.trim()) continue;

            day.studySeconds[subject] = safeNumber(seconds);
        }
    }

    day.breakSeconds = safeNumber(rawDay.breakSeconds);

    day.completedSessions = safeNumber(
        rawDay.completedSessions
    );

    if (Array.isArray(rawDay.sessions)) {
        day.sessions = rawDay.sessions
            .slice(-10000)
            .map((session, index) =>
                normalizeSession(session, date, index)
            )
            .filter(Boolean);
    }

    return day;
}

// ==========================================
// SLEEP DATA NORMALIZATION
// ==========================================

function normalizeSleepRecord(record, index = 0) {
    if (!record || typeof record !== "object") {
        return null;
    }

    const bedtime = new Date(record.bedtime);
    const wakeTime = new Date(record.wakeTime);

    if (
        Number.isNaN(bedtime.getTime()) ||
        Number.isNaN(wakeTime.getTime()) ||
        wakeTime <= bedtime
    ) {
        return null;
    }

    const durationMs = wakeTime.getTime() - bedtime.getTime();

    if (durationMs > 24 * 60 * 60 * 1000) {
        return null;
    }

    const quality = Number(record.quality);

    return {
        id: typeof record.id === "string"
            ? record.id
            : `sleep-${index}-${bedtime.getTime()}`,

        type: record.type === "nap"
            ? "nap"
            : "main",

        bedtime: bedtime.toISOString(),
        wakeTime: wakeTime.toISOString(),

        durationMinutes: Math.round(
            durationMs / 60000
        ),

        quality:
            Number.isInteger(quality) &&
            quality >= 1 &&
            quality <= 5
                ? quality
                : null,

        note: String(record.note || "")
            .trim()
            .slice(0, 500),

        createdAt:
            typeof record.createdAt === "string"
                ? record.createdAt
                : bedtime.toISOString(),

        updatedAt:
            typeof record.updatedAt === "string"
                ? record.updatedAt
                : wakeTime.toISOString()
    };
}

// ==========================================
// GOAL DATA NORMALIZATION
// ==========================================

function normalizeGoal(goal, index = 0) {
    if (!goal || typeof goal !== "object") {
        return null;
    }

    const title = String(goal.title || "").trim();
    const targetValue = Number(goal.targetValue);

    if (
        !title ||
        title.length > 80 ||
        !VALID_GOAL_METRICS.includes(goal.metric) ||
        !VALID_GOAL_PERIODS.includes(goal.period) ||
        !Number.isFinite(targetValue) ||
        targetValue <= 0 ||
        targetValue > 10000
    ) {
        return null;
    }

    const subject = String(goal.subject || "").trim();

    if (
        goal.metric === "subject_hours" &&
        !subject
    ) {
        return null;
    }

    const now = new Date().toISOString();

    return {
        id: typeof goal.id === "string" && goal.id
            ? goal.id
            : `goal-${index}-${Date.now()}`,

        title,

        metric: goal.metric,

        targetValue,

        period: goal.period,

        subject: goal.metric === "subject_hours"
            ? subject
            : "",

        createdAt:
            typeof goal.createdAt === "string"
                ? goal.createdAt
                : now,

        updatedAt:
            typeof goal.updatedAt === "string"
                ? goal.updatedAt
                : now
    };
}

// ==========================================
// PLAY DATA NORMALIZATION
// ==========================================

function normalizeGame(game, index = 0) {
    if (!game || typeof game !== "object") return null;

    const name = String(game.name || "").trim();

    if (!name || name.length > 60) return null;

    return {
        id: typeof game.id === "string" && game.id
            ? game.id
            : `game-${index}`,
        name,
        createdAt: typeof game.createdAt === "string"
            ? game.createdAt
            : new Date().toISOString(),
        updatedAt: typeof game.updatedAt === "string"
            ? game.updatedAt
            : (typeof game.createdAt === "string"
                ? game.createdAt
                : new Date().toISOString()),
        archived: game.archived === true
    };
}

function normalizePlaySegments(segments, fallbackStart, fallbackEnd) {
    const source = Array.isArray(segments) && segments.length
        ? segments
        : [{ startedAt: fallbackStart, endedAt: fallbackEnd }];

    return source.map(segment => {
        const start = new Date(segment?.startedAt);
        const end = new Date(segment?.endedAt);

        if (
            Number.isNaN(start.getTime()) ||
            Number.isNaN(end.getTime()) ||
            end <= start
        ) {
            return null;
        }

        return {
            startedAt: start.toISOString(),
            endedAt: end.toISOString()
        };
    }).filter(Boolean);
}

function normalizePlaySession(session, index = 0) {
    if (!session || typeof session !== "object") return null;

    const startedAt = new Date(session.startedAt);
    const endedAt = new Date(session.endedAt);
    const seconds = safeNumber(session.seconds);

    if (
        !session.gameId ||
        Number.isNaN(startedAt.getTime()) ||
        Number.isNaN(endedAt.getTime()) ||
        endedAt <= startedAt ||
        seconds <= 0 ||
        !["timer", "manual"].includes(session.source)
    ) {
        return null;
    }

    const segments = normalizePlaySegments(
        session.segments,
        startedAt,
        endedAt
    );

    if (!segments.length) return null;

    return {
        id: typeof session.id === "string" && session.id
            ? session.id
            : `play-session-${index}`,
        gameId: String(session.gameId),
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        seconds,
        source: session.source,
        segments,
        status: "completed",
        note: String(session.note || "").trim().slice(0, 300)
    };
}

function normalizeActivePlaySession(session) {
    if (!session || typeof session !== "object") return null;

    const startedAt = new Date(session.startedAt);
    const status = session.status === "paused"
        ? "paused"
        : session.status === "active"
            ? "active"
            : null;

    if (!session.gameId || Number.isNaN(startedAt.getTime()) || !status) {
        return null;
    }

    const accumulatedSeconds = safeNumber(session.accumulatedSeconds);
    let runningSince = null;

    if (status === "active") {
        const runningDate = new Date(session.runningSince);

        if (Number.isNaN(runningDate.getTime())) return null;
        runningSince = runningDate.toISOString();
    }

    const segments = Array.isArray(session.segments)
        ? normalizePlaySegments(
            session.segments,
            startedAt,
            session.runningSince || startedAt
        )
        : [];

    return {
        id: typeof session.id === "string" && session.id
            ? session.id
            : createId("play"),
        gameId: String(session.gameId),
        startedAt: startedAt.toISOString(),
        accumulatedSeconds,
        status,
        runningSince,
        segments
    };
}

function getActivePlayElapsedSeconds(session, now = Date.now()) {
    if (!session) return 0;

    const currentRun = session.status === "active" && session.runningSince
        ? Math.max(0, Math.floor((now - new Date(session.runningSince).getTime()) / 1000))
        : 0;

    return safeNumber(session.accumulatedSeconds) + currentRun;
}
// ==========================================
// DATABASE NORMALIZATION
// ==========================================

function normalizeDatabase(raw) {
    const database = createDefaultDatabase();

    if (!raw || typeof raw !== "object") {
        return database;
    }

    if (raw.meta && typeof raw.meta === "object") {
        database.meta.createdAt =
            raw.meta.createdAt || database.meta.createdAt;

        database.meta.updatedAt =
            raw.meta.updatedAt || database.meta.updatedAt;
    }

    // SETTINGS
    if (raw.settings && typeof raw.settings === "object") {
        database.settings.theme =
            raw.settings.theme === "light"
                ? "light"
                : "dark";

        database.settings.language =
            ["en", "vi", "bi"].includes(raw.settings.language)
                ? raw.settings.language
                : "en";

        const timer = raw.settings.timer || {};

        const focus = safeNumber(timer.focusMinutes, 45);
        const rest = safeNumber(timer.breakMinutes, 10);

        database.settings.timer = {
            focusMinutes: Math.min(300, Math.max(1, focus)),
            breakMinutes: Math.min(120, Math.max(1, rest))
        };
    }

    // STUDY
    const days = raw.study?.days;

    if (days && typeof days === "object") {
        for (const [date, day] of Object.entries(days)) {
            if (!isValidDateKey(date)) continue;

            database.study.days[date] = normalizeDay(date, day);
        }
    }

    // PLAY
    if (raw.play && typeof raw.play === "object") {
        const games = Array.isArray(raw.play.games) ? raw.play.games : [];
        const sessions = Array.isArray(raw.play.sessions) ? raw.play.sessions : [];

        database.play.games = games
            .slice(-1000)
            .map(normalizeGame)
            .filter(Boolean);

        // IDs must be unique to keep game/session references deterministic.
        const seenGameIds = new Set();
        database.play.games = database.play.games.filter(game => {
            if (seenGameIds.has(game.id)) return false;
            seenGameIds.add(game.id);
            return true;
        });

        const validGameIds = new Set(database.play.games.map(game => game.id));

        database.play.sessions = sessions
            .slice(-10000)
            .map(normalizePlaySession)
            .filter(Boolean)
            .filter(session => validGameIds.has(session.gameId));

        const seenSessionIds = new Set();
        database.play.sessions = database.play.sessions.filter(session => {
            if (seenSessionIds.has(session.id)) return false;
            seenSessionIds.add(session.id);
            return true;
        });

        const activeSession = normalizeActivePlaySession(raw.play.activeSession);
        const activeGame = activeSession
            ? database.play.games.find(game => game.id === activeSession.gameId)
            : null;

        database.play.activeSession =
            activeGame && !activeGame.archived ? activeSession : null;
    }

    // SLEEP
    if (raw.sleep && typeof raw.sleep === "object") {
        if (Array.isArray(raw.sleep.records)) {
            database.sleep.records = raw.sleep.records
                .slice(-10000)
                .map(normalizeSleepRecord)
                .filter(Boolean);
        }

        const schedule = raw.sleep.schedule || {};

        database.sleep.schedule = {
            enabled: schedule.enabled === true,

            bedtime: isValidTime(schedule.bedtime)
                ? schedule.bedtime
                : "23:00",

            wakeTime: isValidTime(schedule.wakeTime)
                ? schedule.wakeTime
                : "07:00"
        };
    }

    // JOURNAL
    if (Array.isArray(raw.journal)) {
        database.journal = raw.journal.slice(-10000);
    }

    // GOALS
    if (Array.isArray(raw.goals)) {
        database.goals = raw.goals
            .slice(-1000)
            .map(normalizeGoal)
            .filter(Boolean);
    }

    return database;
}

// ==========================================
// READ & WRITE DATABASE
// ==========================================

function readDatabase() {
    const raw = localStorage.getItem(DATABASE_KEY);

    if (!raw) {
        return createDefaultDatabase();
    }

    try {
        return normalizeDatabase(JSON.parse(raw));
    } catch (error) {
        console.error("RE:START storage read error:", error);

        throw new Error(
            "RE:START data is damaged or unreadable."
        );
    }
}

function writeDatabase(database) {
    database.meta.updatedAt = new Date().toISOString();

    try {
        localStorage.setItem(
            DATABASE_KEY,
            JSON.stringify(database)
        );
    } catch (error) {
        console.error("RE:START storage write error:", error);

        throw new Error(
            "Could not save data. Browser storage may be full."
        );
    }
}

// ==========================================
// M02 DATA MIGRATION
// ==========================================

function migrateLegacyData(database) {
    try {
        const rawTimer = localStorage.getItem(LEGACY_TIMER_KEY);

        if (rawTimer) {
            const oldTimer = JSON.parse(rawTimer);
            const date = oldTimer?.date;

            if (isValidDateKey(date)) {
                const oldDay = normalizeDay(date, oldTimer);
                const existing = database.study.days[date];

                if (!existing) {
                    database.study.days[date] = oldDay;
                } else {
                    for (const [subject, seconds] of Object.entries(
                        oldDay.studySeconds
                    )) {
                        existing.studySeconds[subject] = Math.max(
                            existing.studySeconds[subject] || 0,
                            seconds
                        );
                    }

                    existing.breakSeconds = Math.max(
                        existing.breakSeconds,
                        oldDay.breakSeconds
                    );

                    existing.completedSessions = Math.max(
                        existing.completedSessions,
                        oldDay.completedSessions
                    );
                }
            }
        }
    } catch (error) {
        console.warn("M02 data migration failed:", error);
    }

    try {
        const oldSettings = JSON.parse(
            localStorage.getItem(LEGACY_TIMER_SETTINGS_KEY) || "null"
        );

        if (oldSettings) {
            const focus = safeNumber(oldSettings.focusMinutes, 45);
            const rest = safeNumber(oldSettings.breakMinutes, 10);

            database.settings.timer = {
                focusMinutes: Math.min(300, Math.max(1, focus)),
                breakMinutes: Math.min(120, Math.max(1, rest))
            };
        }
    } catch (error) {
        console.warn("Timer settings migration failed:", error);
    }

    const oldTheme = localStorage.getItem(LEGACY_THEME_KEY);

    if (oldTheme === "light" || oldTheme === "dark") {
        database.settings.theme = oldTheme;
    }
}

// ==========================================
// INITIALIZE STORAGE
// ==========================================

export function initializeStorage() {
    const existing = localStorage.getItem(DATABASE_KEY);

    if (!existing) {
        const database = createDefaultDatabase();

        migrateLegacyData(database);
        writeDatabase(database);

        return;
    }

    readDatabase();
}

// ==========================================
// SETTINGS
// ==========================================

export function getSettings() {
    const database = readDatabase();

    return {
        theme: database.settings.theme,
        language: database.settings.language,
        timer: { ...database.settings.timer }
    };
}

export function saveSettings(partialSettings = {}) {
    const database = readDatabase();

    if (
        partialSettings.theme === "dark" ||
        partialSettings.theme === "light"
    ) {
        database.settings.theme = partialSettings.theme;

        localStorage.setItem(
            LEGACY_THEME_KEY,
            partialSettings.theme
        );
    }

    if (
        ["en", "vi", "bi"].includes(partialSettings.language)
    ) {
        database.settings.language = partialSettings.language;
    }

    if (
        partialSettings.timer &&
        typeof partialSettings.timer === "object"
    ) {
        const focus = Number(partialSettings.timer.focusMinutes);
        const rest = Number(partialSettings.timer.breakMinutes);

        if (
            Number.isInteger(focus) &&
            focus >= 1 &&
            focus <= 300
        ) {
            database.settings.timer.focusMinutes = focus;
        }

        if (
            Number.isInteger(rest) &&
            rest >= 1 &&
            rest <= 120
        ) {
            database.settings.timer.breakMinutes = rest;
        }

        localStorage.setItem(
            LEGACY_TIMER_SETTINGS_KEY,
            JSON.stringify(database.settings.timer)
        );
    }

    writeDatabase(database);

    return getSettings();
}

// ==========================================
// DAILY STUDY DATA
// ==========================================

export function getDayRecord(date = getTodayKey()) {
    if (!isValidDateKey(date)) {
        throw new Error("Invalid date.");
    }

    const database = readDatabase();

    return normalizeDay(
        date,
        database.study.days[date]
    );
}

export function saveDaySummary(date, summary = {}) {
    if (!isValidDateKey(date)) {
        throw new Error("Invalid date.");
    }

    const database = readDatabase();

    const day = normalizeDay(
        date,
        database.study.days[date]
    );

    if (
        summary.studySeconds &&
        typeof summary.studySeconds === "object"
    ) {
        day.studySeconds = {};

        for (const [subject, seconds] of Object.entries(
            summary.studySeconds
        )) {
            if (!subject.trim()) continue;

            day.studySeconds[subject] = safeNumber(seconds);
        }
    }

    if (summary.breakSeconds !== undefined) {
        day.breakSeconds = safeNumber(summary.breakSeconds);
    }

    if (summary.completedSessions !== undefined) {
        day.completedSessions = safeNumber(
            summary.completedSessions
        );
    }

    database.study.days[date] = day;

    writeDatabase(database);

    return normalizeDay(date, day);
}

// ==========================================
// STUDY SESSION HISTORY
// ==========================================

export function addSessionRecord(date, session) {
    if (!isValidDateKey(date)) {
        throw new Error("Invalid date.");
    }

    const database = readDatabase();

    const day = normalizeDay(
        date,
        database.study.days[date]
    );

    const record = normalizeSession(
        session,
        date,
        day.sessions.length
    );

    if (!record) {
        return day;
    }

    day.sessions.push(record);

    if (day.sessions.length > 10000) {
        day.sessions = day.sessions.slice(-10000);
    }

    database.study.days[date] = day;

    writeDatabase(database);

    return normalizeDay(date, day);
}

export function getStudyHistory() {
    const database = readDatabase();

    return Object.values(database.study.days)
        .map(day => normalizeDay(day.date, day))
        .sort((a, b) => b.date.localeCompare(a.date));
}
// ==========================================
// PLAY TRACKER: GAME LIBRARY
// ==========================================

export function getPlayData() {
    const database = readDatabase();

    return {
        games: database.play.games.map(game => ({ ...game })),
        sessions: database.play.sessions.map(session => ({
            ...session,
            segments: session.segments.map(segment => ({ ...segment }))
        })),
        activeSession: database.play.activeSession
            ? {
                ...database.play.activeSession,
                segments: database.play.activeSession.segments.map(segment => ({ ...segment }))
            }
            : null
    };
}

export function getGames({ includeArchived = true } = {}) {
    const database = readDatabase();

    return database.play.games
        .filter(game => includeArchived || !game.archived)
        .map(game => ({ ...game }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

export function saveGame(game) {
    if (!game || typeof game !== "object") {
        throw new Error("Invalid game.");
    }

    const name = String(game.name || "").trim();

    if (!name) throw new Error("Please enter a game name.");
    if (name.length > 60) throw new Error("Game name cannot exceed 60 characters.");

    const database = readDatabase();
    const existingIndex = database.play.games.findIndex(item => item.id === game.id);
    const existing = existingIndex >= 0 ? database.play.games[existingIndex] : null;

    const duplicate = database.play.games.some(item =>
        item.id !== existing?.id &&
        item.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    );

    if (duplicate) throw new Error("This game is already in your library.");

    if (!existing && database.play.games.length >= 1000) {
        throw new Error("Maximum number of games reached.");
    }

    const now = new Date().toISOString();
    const savedGame = {
        id: existing?.id || (game.id ? String(game.id) : createId("game")),
        name,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        archived: existing ? existing.archived : false
    };

    if (existingIndex >= 0) {
        database.play.games[existingIndex] = savedGame;
    } else {
        if (database.play.games.some(item => item.id === savedGame.id)) {
            throw new Error("A game with this ID already exists.");
        }
        database.play.games.push(savedGame);
    }

    writeDatabase(database);
    return { ...savedGame };
}

export function archiveGame(id) {
    if (!id) return false;

    const database = readDatabase();
    const game = database.play.games.find(item => item.id === id);

    if (!game) return false;

    if (database.play.activeSession?.gameId === id) {
        throw new Error("Finish or pause and clear the active play session before archiving this game.");
    }

    game.archived = true;
    game.updatedAt = new Date().toISOString();

    writeDatabase(database);
    return true;
}

export function restoreGame(id) {
    if (!id) return false;

    const database = readDatabase();
    const game = database.play.games.find(item => item.id === id);

    if (!game) return false;

    game.archived = false;
    game.updatedAt = new Date().toISOString();

    writeDatabase(database);
    return true;
}

// ==========================================
// PLAY TRACKER: SESSIONS
// ==========================================

export function getPlaySessions({ from, to, gameId } = {}) {
    const database = readDatabase();

    return database.play.sessions
        .filter(session => !gameId || session.gameId === gameId)
        .filter(session => !from || session.endedAt >= from)
        .filter(session => !to || session.startedAt <= to)
        .map(session => ({
            ...session,
            segments: session.segments.map(segment => ({ ...segment }))
        }))
        .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
}

export function savePlaySession(session) {
    if (!session || typeof session !== "object") {
        throw new Error("Invalid play session.");
    }

    const database = readDatabase();
    const game = database.play.games.find(item => item.id === session.gameId);

    if (!game || game.archived) {
        throw new Error("Choose an active game from your library.");
    }

    const startedAt = new Date(session.startedAt);
    const endedAt = new Date(session.endedAt);
    const seconds = Number(session.seconds);

    if (
        Number.isNaN(startedAt.getTime()) ||
        Number.isNaN(endedAt.getTime()) ||
        endedAt <= startedAt
    ) {
        throw new Error("Please enter a valid start and end time.");
    }

    if (!Number.isFinite(seconds) || !Number.isInteger(seconds) || seconds <= 0) {
        throw new Error("Play duration must be a positive whole number of seconds.");
    }

    if (seconds > Math.floor((endedAt - startedAt) / 1000)) {
        throw new Error("Play duration cannot exceed the session time range.");
    }

    const source = session.source === "timer" ? "timer" : "manual";
    const segments = normalizePlaySegments(
        session.segments,
        startedAt,
        endedAt
    );

    if (!segments.length) {
        throw new Error("The session has no valid time segments.");
    }

    const existingIndex = database.play.sessions.findIndex(item => item.id === session.id);
    const existing = existingIndex >= 0 ? database.play.sessions[existingIndex] : null;

    const savedSession = {
        id: existing?.id || (session.id ? String(session.id) : createId("play-session")),
        gameId: game.id,
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        seconds,
        source,
        segments,
        status: "completed",
        note: String(session.note || "").trim().slice(0, 300)
    };

    if (existingIndex >= 0) {
        database.play.sessions[existingIndex] = savedSession;
    } else {
        if (database.play.sessions.some(item => item.id === savedSession.id)) {
            throw new Error("A play session with this ID already exists.");
        }
        if (database.play.sessions.length >= 10000) {
            throw new Error("Maximum number of play sessions reached.");
        }
        database.play.sessions.push(savedSession);
    }

    writeDatabase(database);
    return {
        ...savedSession,
        segments: savedSession.segments.map(segment => ({ ...segment }))
    };
}

export function deletePlaySession(id) {
    if (!id) return false;

    const database = readDatabase();
    const previousLength = database.play.sessions.length;

    database.play.sessions = database.play.sessions.filter(session => session.id !== id);

    const deleted = database.play.sessions.length !== previousLength;
    if (deleted) writeDatabase(database);

    return deleted;
}

// ==========================================
// PLAY TRACKER: TIMER
// ==========================================

export function getActivePlaySession() {
    const database = readDatabase();
    const session = database.play.activeSession;

    if (!session) return null;

    return {
        ...session,
        segments: session.segments.map(segment => ({ ...segment })),
        elapsedSeconds: getActivePlayElapsedSeconds(session)
    };
}

export function startPlaySession(gameId, now = new Date()) {
    const timestamp = new Date(now);

    if (Number.isNaN(timestamp.getTime())) {
        throw new Error("Invalid start time.");
    }

    const database = readDatabase();

    if (database.play.activeSession) {
        throw new Error("A play session is already active. Finish or clear it first.");
    }

    const game = database.play.games.find(item => item.id === gameId && !item.archived);
    if (!game) throw new Error("Choose an active game from your library.");

    const iso = timestamp.toISOString();
    const session = {
        id: createId("play"),
        gameId: game.id,
        startedAt: iso,
        accumulatedSeconds: 0,
        status: "active",
        runningSince: iso,
        segments: []
    };

    database.play.activeSession = session;
    writeDatabase(database);

    return getActivePlaySession();
}

export function pausePlaySession(now = new Date()) {
    const timestamp = new Date(now);
    if (Number.isNaN(timestamp.getTime())) throw new Error("Invalid pause time.");

    const database = readDatabase();
    const session = database.play.activeSession;

    if (!session || session.status !== "active") {
        throw new Error("There is no running play session to pause.");
    }

    const runningSince = new Date(session.runningSince);
    if (timestamp <= runningSince) throw new Error("Pause time must be after the start of this run.");

    const endIso = timestamp.toISOString();
    session.accumulatedSeconds += Math.floor((timestamp - runningSince) / 1000);
    session.segments.push({
        startedAt: runningSince.toISOString(),
        endedAt: endIso
    });
    session.status = "paused";
    session.runningSince = null;

    writeDatabase(database);
    return getActivePlaySession();
}

export function resumePlaySession(now = new Date()) {
    const timestamp = new Date(now);
    if (Number.isNaN(timestamp.getTime())) throw new Error("Invalid resume time.");

    const database = readDatabase();
    const session = database.play.activeSession;

    if (!session || session.status !== "paused") {
        throw new Error("There is no paused play session to resume.");
    }

    session.status = "active";
    session.runningSince = timestamp.toISOString();

    writeDatabase(database);
    return getActivePlaySession();
}

export function finishPlaySession(now = new Date(), note = "") {
    const timestamp = new Date(now);
    if (Number.isNaN(timestamp.getTime())) throw new Error("Invalid finish time.");

    const database = readDatabase();
    const session = database.play.activeSession;

    if (!session) throw new Error("There is no play session to finish.");

    const completed = {
        ...session,
        segments: session.segments.map(segment => ({ ...segment }))
    };

    if (session.status === "active") {
        const runningSince = new Date(session.runningSince);
        if (timestamp <= runningSince) {
            throw new Error("Finish time must be after the current run started.");
        }

        completed.accumulatedSeconds += Math.floor((timestamp - runningSince) / 1000);
        completed.segments.push({
            startedAt: runningSince.toISOString(),
            endedAt: timestamp.toISOString()
        });
    }

    const seconds = safeNumber(completed.accumulatedSeconds);
    if (seconds <= 0) throw new Error("This play session is too short to save.");

    const saved = {
        id: completed.id,
        gameId: completed.gameId,
        startedAt: completed.startedAt,
        endedAt: timestamp.toISOString(),
        seconds,
        source: "timer",
        segments: completed.segments,
        note
    };

    // Save the completed record and clear the active timer in one database write.
    const normalized = normalizePlaySession(saved, database.play.sessions.length);
    if (!normalized) throw new Error("Could not validate the completed play session.");

    database.play.sessions.push(normalized);
    if (database.play.sessions.length > 10000) {
        database.play.sessions = database.play.sessions.slice(-10000);
    }
    database.play.activeSession = null;

    writeDatabase(database);
    return {
        ...normalized,
        segments: normalized.segments.map(segment => ({ ...segment }))
    };
}

export function clearActivePlaySession() {
    const database = readDatabase();

    if (!database.play.activeSession) return false;

    database.play.activeSession = null;
    writeDatabase(database);
    return true;
}

// Returns daily play totals using the actual active segments, split at local midnight.
export function getPlayDailyTotals({ from, to, gameId } = {}) {
    const sessions = getPlaySessions({ gameId });
    const totals = {};

    for (const session of sessions) {
        for (const segment of session.segments) {
            let cursor = new Date(segment.startedAt);
            const end = new Date(segment.endedAt);

            while (cursor < end) {
                const nextMidnight = new Date(
                    cursor.getFullYear(),
                    cursor.getMonth(),
                    cursor.getDate() + 1
                );
                const segmentEnd = new Date(Math.min(end.getTime(), nextMidnight.getTime()));
                const date = [
                    cursor.getFullYear(),
                    String(cursor.getMonth() + 1).padStart(2, "0"),
                    String(cursor.getDate()).padStart(2, "0")
                ].join("-");

                if ((!from || date >= from) && (!to || date <= to)) {
                    totals[date] = (totals[date] || 0) +
                        Math.max(0, Math.floor((segmentEnd - cursor) / 1000));
                }

                cursor = segmentEnd;
            }
        }
    }

    return Object.entries(totals)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, seconds]) => ({ date, seconds }));
}
// ==========================================
// SLEEP RECORDS
// ==========================================

export function getSleepRecords() {
    const database = readDatabase();

    return database.sleep.records
        .map(normalizeSleepRecord)
        .filter(Boolean)
        .sort((a, b) =>
            new Date(b.wakeTime) - new Date(a.wakeTime)
        );
}

export function saveSleepRecord(record) {
    if (!record || typeof record !== "object") {
        throw new Error("Invalid sleep record.");
    }

    const bedtime = new Date(record.bedtime);
    const wakeTime = new Date(record.wakeTime);

    if (
        Number.isNaN(bedtime.getTime()) ||
        Number.isNaN(wakeTime.getTime())
    ) {
        throw new Error("Please enter valid sleep and wake-up times.");
    }

    const durationMs = wakeTime.getTime() - bedtime.getTime();

    if (durationMs <= 0) {
        throw new Error("Wake-up time must be later than bedtime.");
    }

    if (durationMs > 24 * 60 * 60 * 1000) {
        throw new Error("A sleep record cannot exceed 24 hours.");
    }

    let quality = null;

    if (
        record.quality !== null &&
        record.quality !== undefined &&
        record.quality !== ""
    ) {
        quality = Number(record.quality);

        if (
            !Number.isInteger(quality) ||
            quality < 1 ||
            quality > 5
        ) {
            throw new Error("Sleep quality must be between 1 and 5.");
        }
    }

    const database = readDatabase();

    const existingIndex = database.sleep.records.findIndex(
        item => item.id === record.id
    );

    const now = new Date().toISOString();

    const existingRecord = existingIndex >= 0
        ? database.sleep.records[existingIndex]
        : null;

    const savedRecord = {
        id: existingRecord?.id || record.id || createId("sleep"),

        type: record.type === "nap"
            ? "nap"
            : "main",

        bedtime: bedtime.toISOString(),
        wakeTime: wakeTime.toISOString(),

        durationMinutes: Math.round(
            durationMs / 60000
        ),

        quality,

        note: String(record.note || "")
            .trim()
            .slice(0, 500),

        createdAt:
            existingRecord?.createdAt || now,

        updatedAt: now
    };

    if (existingIndex >= 0) {
        database.sleep.records[existingIndex] = savedRecord;
    } else {
        database.sleep.records.push(savedRecord);
    }

    if (database.sleep.records.length > 10000) {
        database.sleep.records = database.sleep.records.slice(-10000);
    }

    writeDatabase(database);

    return savedRecord;
}

export function deleteSleepRecord(id) {
    if (!id) {
        return false;
    }

    const database = readDatabase();

    const originalLength = database.sleep.records.length;

    database.sleep.records = database.sleep.records.filter(
        record => record.id !== id
    );

    const deleted =
        database.sleep.records.length !== originalLength;

    if (deleted) {
        writeDatabase(database);
    }

    return deleted;
}

// ==========================================
// SLEEP SCHEDULE
// ==========================================

export function getSleepSchedule() {
    const database = readDatabase();

    return {
        ...database.sleep.schedule
    };
}

export function saveSleepSchedule(schedule = {}) {
    if (!isValidTime(schedule.bedtime)) {
        throw new Error("Invalid bedtime.");
    }

    if (!isValidTime(schedule.wakeTime)) {
        throw new Error("Invalid wake-up time.");
    }

    const database = readDatabase();

    database.sleep.schedule = {
        enabled: schedule.enabled === true,
        bedtime: schedule.bedtime,
        wakeTime: schedule.wakeTime
    };

    writeDatabase(database);

    return {
        ...database.sleep.schedule
    };
}

// ==========================================
// GOALS
// ==========================================

export function getGoals() {
    const database = readDatabase();

    return database.goals
        .map((goal, index) => normalizeGoal(goal, index))
        .filter(Boolean)
        .sort((a, b) =>
            new Date(b.createdAt) - new Date(a.createdAt)
        );
}

export function saveGoal(goal) {
    if (!goal || typeof goal !== "object") {
        throw new Error("Invalid goal.");
    }

    const title = String(goal.title || "").trim();
    const targetValue = Number(goal.targetValue);

    if (!title) {
        throw new Error("Please enter a goal name.");
    }

    if (title.length > 80) {
        throw new Error("Goal name cannot exceed 80 characters.");
    }

    if (!VALID_GOAL_METRICS.includes(goal.metric)) {
        throw new Error("Invalid goal type.");
    }

    if (!VALID_GOAL_PERIODS.includes(goal.period)) {
        throw new Error("Invalid goal period.");
    }

    if (
        !Number.isFinite(targetValue) ||
        targetValue <= 0 ||
        targetValue > 10000
    ) {
        throw new Error("Please enter a valid target.");
    }

    const subject = String(goal.subject || "").trim();

    if (
        goal.metric === "subject_hours" &&
        !subject
    ) {
        throw new Error("Please select a subject.");
    }

    if (
        goal.metric === "focus_sessions" &&
        !Number.isInteger(targetValue)
    ) {
        throw new Error("Focus session target must be a whole number.");
    }

    const database = readDatabase();

    const existingIndex = database.goals.findIndex(
        item => item.id === goal.id
    );

    const existing = existingIndex >= 0
        ? normalizeGoal(database.goals[existingIndex], existingIndex)
        : null;

    const now = new Date().toISOString();

    const savedGoal = {
        id: existing?.id || goal.id || createId("goal"),

        title,
        metric: goal.metric,
        targetValue,
        period: goal.period,

        subject: goal.metric === "subject_hours"
            ? subject
            : "",

        createdAt: existing?.createdAt || now,
        updatedAt: now
    };

    if (existingIndex >= 0) {
        database.goals[existingIndex] = savedGoal;
    } else {
        if (database.goals.length >= 1000) {
            throw new Error("Maximum number of goals reached.");
        }

        database.goals.push(savedGoal);
    }

    writeDatabase(database);

    return savedGoal;
}

export function deleteGoal(id) {
    if (!id) {
        return false;
    }

    const database = readDatabase();

    const previousLength = database.goals.length;

    database.goals = database.goals.filter(
        goal => goal.id !== id
    );

    const deleted =
        database.goals.length !== previousLength;

    if (deleted) {
        writeDatabase(database);
    }

    return deleted;
}

// ==========================================
// STORAGE SUMMARY
// ==========================================

export function getStorageSummary() {
    const database = readDatabase();

    const days = Object.values(database.study.days);

    const totalStudySeconds = days.reduce((total, day) => {
        const dailyTotal = Object.values(day.studySeconds)
            .reduce((sum, seconds) => sum + safeNumber(seconds), 0);

        return total + dailyTotal;
    }, 0);

    const sessionCount = days.reduce(
        (total, day) => total + day.sessions.length,
        0
    );

    const serialized = JSON.stringify(database);

    let storageBytes;

    try {
        storageBytes = new Blob([serialized]).size;
    } catch {
        storageBytes = serialized.length;
    }

    return {
        studyDays: days.length,
        sessionCount,
        totalStudySeconds,
        sleepRecordCount: database.sleep.records.length,
        goalCount: database.goals.length,
        gameCount: database.play.games.length,
        playSessionCount: database.play.sessions.length,
        totalPlaySeconds: database.play.sessions.reduce(
            (total, session) => total + safeNumber(session.seconds),
            0
        ),
        storageBytes,
        lastUpdated: database.meta.updatedAt
    };
}

// ==========================================
// BACKUP & RESTORE
// ==========================================

export function createBackup() {
    return {
        app: "RE:START",
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        data: readDatabase()
    };
}

export function importBackup(rawBackup) {
    let backup = rawBackup;

    if (typeof rawBackup === "string") {
        try {
            backup = JSON.parse(rawBackup);
        } catch {
            throw new Error("Invalid JSON backup file.");
        }
    }

    if (
        !backup ||
        backup.app !== "RE:START" ||
        backup.formatVersion !== 1 ||
        !backup.data
    ) {
        throw new Error("Unsupported RE:START backup file.");
    }

    const database = normalizeDatabase(backup.data);

    writeDatabase(database);

    localStorage.removeItem(LEGACY_TIMER_KEY);

    localStorage.setItem(
        LEGACY_THEME_KEY,
        database.settings.theme
    );

    localStorage.setItem(
        LEGACY_TIMER_SETTINGS_KEY,
        JSON.stringify(database.settings.timer)
    );

    return getStorageSummary();
}

// ==========================================
// DATE FORMATTING
// ==========================================

export function formatStorageDate(value) {
    if (!value) {
        return "Not available";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Not available";
    }

    return date.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}