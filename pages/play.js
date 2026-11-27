import {
    getGames,
    getPlayData,
    getPlayDailyTotals,
    getActivePlaySession,
    saveGame,
    archiveGame,
    restoreGame,
    savePlaySession,
    deletePlaySession,
    startPlaySession,
    pausePlaySession,
    resumePlaySession,
    finishPlaySession,
    clearActivePlaySession
} from "../js/storage.js";

let ticker = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;

    if (hours) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
    if (minutes) return `${minutes}m ${String(secs).padStart(2, "0")}s`;
    return `${secs}s`;
}

function localDateTimeValue(date) {
    const value = new Date(date);
    return new Date(value.getTime() - value.getTimezoneOffset() * 60000)
        .toISOString().slice(0, 16);
}

function localDateKey(date) {
    const value = new Date(date);

    return [
        value.getFullYear(),
        String(value.getMonth() + 1).padStart(2, "0"),
        String(value.getDate()).padStart(2, "0")
    ].join("-");
}

function getLastSevenDays() {
    const end = localDateKey(new Date());
    const startDate = new Date();

    startDate.setHours(0, 0, 0, 0);
    startDate.setDate(startDate.getDate() - 6);

    return {
        from: localDateKey(startDate),
        to: end
    };
}

function getStats() {
    const { from, to } = getLastSevenDays();
    const data = getPlayData();

    const rangeStart = new Date(`${from}T00:00:00`);
    const rangeEnd = new Date(`${to}T23:59:59.999`);

    // Tổng thời gian được chia theo ngày địa phương.
    const totals = getPlayDailyTotals({ from, to });

    const totalSeconds = totals.reduce(
        (sum, item) => sum + Number(item.seconds || 0),
        0
    );

    // Chỉ tính phiên có ít nhất một đoạn chơi nằm trong khoảng thống kê.
    const sessions = data.sessions.filter(session =>
        Array.isArray(session.segments) && session.segments.some(segment => {
            const segmentStart = new Date(segment.startedAt);
            const segmentEnd = new Date(segment.endedAt);

            return Number.isFinite(segmentStart.getTime()) &&
                Number.isFinite(segmentEnd.getTime()) &&
                segmentEnd > rangeStart &&
                segmentStart <= rangeEnd;
        })
    );

    const today = localDateKey(new Date());

    const todaySeconds = getPlayDailyTotals({
        from: today,
        to: today
    }).reduce(
        (sum, item) => sum + Number(item.seconds || 0),
        0
    );

    // Tính riêng từng game bằng cùng API chia phiên qua nửa đêm.
    const gameTotals = data.games.map(game => {
        const seconds = getPlayDailyTotals({
            from,
            to,
            gameId: game.id
        }).reduce(
            (sum, item) => sum + Number(item.seconds || 0),
            0
        );

        return {
            id: game.id,
            name: game.name,
            seconds,
            percent: totalSeconds
                ? Math.round(seconds / totalSeconds * 100)
                : 0
        };
    });

    const rankedGames = gameTotals
        .filter(game => game.seconds > 0)
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, 5);

    return {
        todaySeconds,
        totalSeconds,
        sessionCount: sessions.length,
        gameCount: gameTotals.filter(game => game.seconds > 0).length,
        rankedGames
    };
}

function renderStats() {
    const stats = getStats();

    return `
        <section class="play-stats" aria-label="Play statistics">

            <article class="play-stat play-stat-highlight">
                <span class="play-stat-icon">◷</span>
                <span class="play-stat-label">TODAY</span>
                <strong>${formatDuration(stats.todaySeconds)}</strong>
                <small>Play time</small>
            </article>

            <article class="play-stat">
                <span class="play-stat-icon">▤</span>
                <span class="play-stat-label">LAST 7 DAYS</span>
                <strong>${formatDuration(stats.totalSeconds)}</strong>
                <small>Total tracked time</small>
            </article>

            <article class="play-stat">
                <span class="play-stat-icon">⌁</span>
                <span class="play-stat-label">SESSIONS</span>
                <strong>${stats.sessionCount}</strong>
                <small>Completed sessions</small>
            </article>

            <article class="play-stat">
                <span class="play-stat-icon">▦</span>
                <span class="play-stat-label">GAMES</span>
                <strong>${stats.gameCount}</strong>
                <small>Unique titles</small>
            </article>

        </section>
    `;
}

function renderGameBreakdown() {
    const stats = getStats();

    if (!stats.rankedGames.length) {
        return `
            <div class="play-empty">
                No play sessions recorded in the last 7 days.
            </div>
        `;
    }

    return `
        <div class="play-breakdown-list">

            ${stats.rankedGames.map((game, index) => `
                <div class="play-breakdown-item">

                    <div class="play-breakdown-top">
                        <span class="play-rank">
                            ${String(index + 1).padStart(2, "0")}
                        </span>

                        <strong>${escapeHTML(game.name)}</strong>

                        <span>${formatDuration(game.seconds)}</span>
                    </div>

                    <div class="play-progress">
                        <span style="width:${game.percent}%"></span>
                    </div>

                </div>
            `).join("")}

        </div>
    `;
}

function renderGameOptions(games) {
    return games
        .filter(game => !game.archived)
        .map(game => `
            <option value="${escapeHTML(game.id)}">
                ${escapeHTML(game.name)}
            </option>
        `)
        .join("");
}

function renderTimer(games) {
    const active = getActivePlaySession();

    const game = active
        ? games.find(item => item.id === active.gameId)
        : null;

    const running = active?.status === "active";
    const paused = active?.status === "paused";
    const elapsed = active?.elapsedSeconds || 0;

    return `
        <article class="play-panel play-timer-panel">

            <div class="play-panel-heading">
                <div>
                    <span class="play-eyebrow">TRACK YOUR TIME</span>
                    <h2>Session timer</h2>
                    <p>One session at a time. Every minute accounted for.</p>
                </div>

                <span class="play-status ${running ? "is-live" : paused ? "is-paused" : ""}">
                    <i></i>
                    ${running ? "LIVE" : paused ? "PAUSED" : "READY"}
                </span>
            </div>

            <div class="play-timer-content">

                <div class="play-clock">
                    <svg viewBox="0 0 180 180" aria-hidden="true">
                        <circle
                            class="play-clock-track"
                            cx="90" cy="90" r="79"
                        ></circle>

                        <circle
                            class="play-clock-progress"
                            cx="90" cy="90" r="79"
                        ></circle>
                    </svg>

                    <div class="play-clock-center">
                        <strong id="play-timer-display">
                            ${formatDuration(elapsed)}
                        </strong>
                        <span>ELAPSED</span>
                    </div>
                </div>

                <div class="play-timer-details">

                    <span class="play-eyebrow">
                        ${active ? "CURRENT GAME" : "YOUR NEXT SESSION"}
                    </span>

                    <h3>
                        ${active
                            ? escapeHTML(game?.name || "Unknown game")
                            : "Ready when you are."
                        }
                    </h3>

                    <p>
                        ${active
                            ? (paused
                                ? "Your session is paused. Resume whenever you're ready."
                                : "Your session is running. You can navigate around RE:START while it tracks time."
                            )
                            : "Choose a game from your library and start tracking."
                        }
                    </p>

                    ${active ? `
                        <div class="play-current-game">
                            <span>🎮</span>
                            <div>
                                <small>NOW TRACKING</small>
                                <strong>${escapeHTML(game?.name || "Unknown game")}</strong>
                            </div>
                        </div>

                        <div class="play-button-row">

                            ${running ? `
                                <button class="play-btn play-btn-soft" id="play-pause" type="button">
                                    Ⅱ Pause
                                </button>
                            ` : ""}

                            ${paused ? `
                                <button class="play-btn play-btn-primary" id="play-resume" type="button">
                                    ▶ Resume
                                </button>
                            ` : ""}

                            <button class="play-btn play-btn-primary" id="play-finish" type="button">
                                ✓ Finish session
                            </button>

                            <button class="play-btn play-btn-danger" id="play-discard" type="button">
                                Discard
                            </button>

                        </div>

                    ` : `

                        <label class="play-field play-start-picker">
                            <span>SELECT A GAME</span>

                            <select id="play-game-select">
                                <option value="">Choose from your library</option>
                                ${renderGameOptions(games)}
                            </select>
                        </label>

                        <button
                            class="play-btn play-btn-primary play-start-button"
                            id="play-start"
                            type="button"
                            ${games.some(item => !item.archived) ? "" : "disabled"}
                        >
                            ▶ Start session
                        </button>

                    `}

                </div>
            </div>
        </article>
    `;
}
function renderManualForm(games) {
    return `
        <article class="play-panel">

            <div class="play-panel-heading">
                <div>
                    <span class="play-eyebrow">MANUAL ENTRY</span>
                    <h2>Add a forgotten session</h2>
                    <p>Log a session you didn't track in real time.</p>
                </div>

                <span class="play-heading-icon">＋</span>
            </div>

            <form id="play-manual-form" class="play-form">

                <label class="play-field play-field-full">
                    <span>GAME</span>

                    <select id="play-manual-game" required>
                        <option value="">Select a game</option>
                        ${renderGameOptions(games)}
                    </select>
                </label>

                <div class="play-form-grid">

                    <label class="play-field">
                        <span>START</span>
                        <input
                            id="play-manual-start"
                            type="datetime-local"
                            required
                            value="${localDateTimeValue(new Date(Date.now() - 3600000))}"
                        >
                    </label>

                    <label class="play-field">
                        <span>END</span>
                        <input
                            id="play-manual-end"
                            type="datetime-local"
                            required
                            value="${localDateTimeValue(new Date())}"
                        >
                    </label>

                </div>

                <label class="play-field play-field-full">
                    <span>NOTE <small>OPTIONAL</small></span>

                    <input
                        id="play-manual-note"
                        type="text"
                        maxlength="300"
                        placeholder="What did you play? Anything worth noting..."
                    >
                </label>

                <div class="play-form-footer">
                    <span>Times are saved in your local timezone.</span>

                    <button class="play-btn play-btn-primary" type="submit">
                        Save session <span>↗</span>
                    </button>
                </div>

            </form>
        </article>
    `;
}

function renderLibrary(games) {
    return `
        <article class="play-panel">

            <div class="play-panel-heading">
                <div>
                    <span class="play-eyebrow">YOUR COLLECTION</span>
                    <h2>Game library</h2>
                    <p>Manage the games you want to track.</p>
                </div>

                <span class="play-heading-icon">▤</span>
            </div>

            <form id="play-game-form" class="play-add-game-form">
                <input
                    id="play-game-name"
                    type="text"
                    maxlength="60"
                    required
                    placeholder="Add a game, e.g. Valorant"
                    aria-label="Game name"
                >

                <button class="play-btn play-btn-primary" type="submit">
                    ＋ Add game
                </button>
            </form>

            <div class="play-library-list" id="play-game-list">

                ${games.length ? games.map(game => `
                    <div class="play-library-item">

                        <div class="play-library-game">
                            <span class="play-game-avatar">
                                ${game.archived ? "◌" : "🎮"}
                            </span>

                            <div>
                                <strong>${escapeHTML(game.name)}</strong>
                                <small>
                                    ${game.archived ? "ARCHIVED" : "ACTIVE GAME"}
                                </small>
                            </div>
                        </div>

                        <div class="play-library-actions">

                            ${game.archived
                                ? `
                                    <button
                                        type="button"
                                        data-restore-game="${escapeHTML(game.id)}"
                                    >
                                        Restore
                                    </button>
                                `
                                : `
                                    <button
                                        type="button"
                                        data-rename-game="${escapeHTML(game.id)}"
                                    >
                                        Rename
                                    </button>

                                    <button
                                        type="button"
                                        data-archive-game="${escapeHTML(game.id)}"
                                    >
                                        Archive
                                    </button>
                                `
                            }

                        </div>
                    </div>
                `).join("") : `
                    <div class="play-empty">
                        Your game library is empty. Add your first game above.
                    </div>
                `}

            </div>
        </article>
    `;
}

function renderHistory() {
    const data = getPlayData();

    const gameMap = new Map(
        data.games.map(game => [game.id, game])
    );

    const sessions = [...data.sessions]
        .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
        .slice(0, 30);

    if (!sessions.length) {
        return `
            <div class="play-empty">
                Completed play sessions will appear here.
            </div>
        `;
    }

    return `
        <div class="play-history-list">

            ${sessions.map(session => {
                const game = gameMap.get(session.gameId);
                const start = new Date(session.startedAt);

                return `
                    <div class="play-history-item">

                        <span class="play-history-avatar">🎮</span>

                        <div class="play-history-info">
                            <strong>
                                ${escapeHTML(game?.name || "Archived game")}
                            </strong>

                            <small>
                                ${start.toLocaleString()}
                                ·
                                ${session.source === "manual" ? "Manual entry" : "Timer session"}
                            </small>

                            ${session.note ? `
                                <p>${escapeHTML(session.note)}</p>
                            ` : ""}
                        </div>

                        <strong class="play-history-duration">
                            ${formatDuration(session.seconds)}
                        </strong>

                        <button
                            class="play-delete-button"
                            type="button"
                            data-delete-session="${escapeHTML(session.id)}"
                            aria-label="Delete session"
                        >
                            ×
                        </button>

                    </div>
                `;
            }).join("")}

        </div>
    `;
}

export function renderPlayPage() {
    const games = getGames({ includeArchived: true });

    return `
        <main id="restart-play-page" class="restart-play-page">

            <header class="play-hero">
                <div>
                    <span class="play-eyebrow">RE:START / PERSONAL TRACKER</span>
                    <h1>Play Tracker<span>.</span></h1>
                    <p>A clearer picture of where your gaming time goes.</p>
                </div>

                <div class="play-hero-mark" aria-hidden="true">✳</div>
            </header>

            <div class="play-dashboard-grid">
                ${renderTimer(games)}
                ${renderManualForm(games)}
            </div>

            ${renderStats()}

            <div class="play-dashboard-grid play-bottom-grid">

                ${renderLibrary(games)}

                <article class="play-panel">
                    <div class="play-panel-heading">
                        <div>
                            <span class="play-eyebrow">YOUR ACTIVITY</span>
                            <h2>Recent sessions</h2>
                            <p>Your latest completed play sessions.</p>
                        </div>

                        <span class="play-heading-icon">◷</span>
                    </div>

                    ${renderHistory()}
                </article>

            </div>

            <article class="play-panel play-breakdown-panel">
                <div class="play-panel-heading">
                    <div>
                        <span class="play-eyebrow">LAST 7 DAYS</span>
                        <h2>Game breakdown</h2>
                        <p>How your tracked play time is distributed.</p>
                    </div>

                    <span class="play-heading-icon">⌁</span>
                </div>

                ${renderGameBreakdown()}
            </article>

        </main>
    `;
}
export function bindPlayPage() {
    if (ticker) {
        clearInterval(ticker);
        ticker = null;
    }

    const root = $("#restart-play-page");
    if (!root) return;

    const refreshTimer = () => {
        const display = $("#play-timer-display", root);
        const active = getActivePlaySession();

        if (display && active) {
            display.textContent = formatDuration(active.elapsedSeconds);
        }
    };

    if (getActivePlaySession()?.status === "active") {
        ticker = setInterval(refreshTimer, 1000);
    }

    // START SESSION
    $("#play-start", root)?.addEventListener("click", () => {
        try {
            const gameId = $("#play-game-select", root)?.value;

            if (!gameId) {
                throw new Error("Choose a game first.");
            }

            startPlaySession(gameId);
            rerenderPlayPage();

        } catch (error) {
            alert(error.message);
        }
    });

    // PAUSE
    $("#play-pause", root)?.addEventListener("click", () => {
        try {
            pausePlaySession();
            rerenderPlayPage();
        } catch (error) {
            alert(error.message);
        }
    });

    // RESUME
    $("#play-resume", root)?.addEventListener("click", () => {
        try {
            resumePlaySession();
            rerenderPlayPage();
        } catch (error) {
            alert(error.message);
        }
    });

    // FINISH
    $("#play-finish", root)?.addEventListener("click", () => {
        try {
            finishPlaySession();
            rerenderPlayPage();
        } catch (error) {
            alert(error.message);
        }
    });

    // DISCARD
    $("#play-discard", root)?.addEventListener("click", () => {
        if (!confirm("Discard this active session? Its time will not be saved.")) {
            return;
        }

        clearActivePlaySession();
        rerenderPlayPage();
    });

    // MANUAL SESSION
    $("#play-manual-form", root)?.addEventListener("submit", event => {
        event.preventDefault();

        try {
            const gameId = $("#play-manual-game", root).value;
            const startValue = $("#play-manual-start", root).value;
            const endValue = $("#play-manual-end", root).value;

            const start = new Date(startValue);
            const end = new Date(endValue);

            if (
                !gameId ||
                !startValue ||
                !endValue ||
                Number.isNaN(start.getTime()) ||
                Number.isNaN(end.getTime()) ||
                end <= start
            ) {
                throw new Error("Choose a game and enter a valid time range.");
            }

            savePlaySession({
                gameId,
                startedAt: start.toISOString(),
                endedAt: end.toISOString(),
                seconds: Math.floor((end - start) / 1000),
                source: "manual",
                segments: [{
                    startedAt: start.toISOString(),
                    endedAt: end.toISOString()
                }],
                note: $("#play-manual-note", root).value
            });

            rerenderPlayPage();

        } catch (error) {
            alert(error.message);
        }
    });

    // ADD GAME
    $("#play-game-form", root)?.addEventListener("submit", event => {
        event.preventDefault();

        try {
            saveGame({
                name: $("#play-game-name", root).value
            });

            rerenderPlayPage();

        } catch (error) {
            alert(error.message);
        }
    });

    // ARCHIVE GAME
    $$("[data-archive-game]", root).forEach(button => {
        button.addEventListener("click", () => {
            try {
                archiveGame(button.dataset.archiveGame);
                rerenderPlayPage();
            } catch (error) {
                alert(error.message);
            }
        });
    });

    // RESTORE GAME
    $$("[data-restore-game]", root).forEach(button => {
        button.addEventListener("click", () => {
            try {
                restoreGame(button.dataset.restoreGame);
                rerenderPlayPage();
            } catch (error) {
                alert(error.message);
            }
        });
    });

    // RENAME GAME
    $$("[data-rename-game]", root).forEach(button => {
        button.addEventListener("click", () => {
            const game = getGames().find(
                item => item.id === button.dataset.renameGame
            );

            if (!game) return;

            const name = prompt("Rename game:", game.name);
            if (name === null) return;

            try {
                saveGame({ id: game.id, name });
                rerenderPlayPage();
            } catch (error) {
                alert(error.message);
            }
        });
    });

    // DELETE SESSION
    $$("[data-delete-session]", root).forEach(button => {
        button.addEventListener("click", () => {
            if (!confirm("Delete this play session?")) return;

            deletePlaySession(button.dataset.deleteSession);
            rerenderPlayPage();
        });
    });
}

function rerenderPlayPage() {
    const content = $(".page-content");

    if (!content) return;

    content.innerHTML = renderPlayPage();
    bindPlayPage();
}