import {
    getStudyHistory,
    getSleepRecords,
    getSettings,
    getGames,
    getPlayDailyTotals
} from "../js/storage.js";

const ACTIVE_STUDY_KEY = "restart-m02-timer";
const ACTIVE_SLEEP_KEY = "restart-m04-active-sleep";

let selectedRange = "7d";

// ==========================================
// LANGUAGE
// ==========================================

function getLanguage() {
    const language = getSettings().language;
    return ["en", "vi", "bi"].includes(language) ? language : "en";
}

function tx(english, vietnamese) {
    const language = getLanguage();

    if (language === "vi") return vietnamese;
    if (language === "bi") return `${english} · ${vietnamese}`;
    return english;
}

function getLocale() {
    return getLanguage() === "vi" ? "vi-VN" : "en-US";
}

// ==========================================
// DATE & FORMATTING
// ==========================================

function getDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function parseDateKey(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function formatDuration(seconds) {
    const safe = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const remainingSeconds = safe % 60;

    if (getLanguage() === "vi") {
        if (hours > 0) return `${hours} giờ ${minutes} phút`;
        if (minutes > 0) return `${minutes} phút ${remainingSeconds} giây`;
        return `${remainingSeconds} giây`;
    }

    const english = hours > 0
        ? `${hours}h ${minutes}m`
        : minutes > 0
            ? `${minutes}m ${remainingSeconds}s`
            : `${remainingSeconds}s`;

    if (getLanguage() === "bi") {
        const vietnamese = hours > 0
            ? `${hours} giờ ${minutes} phút`
            : minutes > 0
                ? `${minutes} phút ${remainingSeconds} giây`
                : `${remainingSeconds} giây`;

        return `${english} · ${vietnamese}`;
    }

    return english;
}

function formatDate(key, options = {}) {
    return parseDateKey(key).toLocaleDateString(getLocale(), {
        day: "numeric",
        month: "short",
        year: options.year ? "numeric" : undefined,
        weekday: options.weekday ? "short" : undefined
    });
}

function formatMonth(key) {
    return parseDateKey(key).toLocaleDateString(getLocale(), {
        month: "short",
        year: "2-digit"
    });
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function safeDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

// ==========================================
// ACTIVE TIMER PREVIEWS
// ==========================================

function getActiveStudyPreview() {
    try {
        const raw = localStorage.getItem(ACTIVE_STUDY_KEY);

        if (!raw) return null;

        const state = JSON.parse(raw);

        if (
            !state ||
            !state.date ||
            !["focus", "break"].includes(state.phase)
        ) {
            return null;
        }

        const accumulatedMs = Math.max(
            0,
            Number(state.accumulatedMs) || 0
        );

        const remainingMs = Math.max(
            0,
            Number(state.remainingMs) || 0
        );

        const runningMs = state.startedAt
            ? Math.min(
                Math.max(0, Date.now() - Number(state.startedAt)),
                remainingMs
            )
            : 0;

        const seconds = Math.floor(
            (accumulatedMs + runningMs) / 1000
        );

        if (seconds <= 0) return null;

        return {
            date: state.date,
            phase: state.phase,
            subject: typeof state.subject === "string"
                ? state.subject
                : "",
            seconds
        };

    } catch (error) {
        console.warn(
            "Could not read active study timer for analytics:",
            error
        );

        return null;
    }
}

function getActiveSleepPreview() {
    try {
        const raw = localStorage.getItem(ACTIVE_SLEEP_KEY);

        if (!raw) return null;

        const session = JSON.parse(raw);
        const bedtime = safeDate(session?.bedtime);

        if (!session || !bedtime) return null;

        return {
            id: session.id,
            type: session.type === "nap" ? "nap" : "main",
            bedtime: bedtime.toISOString(),
            wakeTime: new Date().toISOString()
        };

    } catch (error) {
        console.warn(
            "Could not read active sleep timer for analytics:",
            error
        );

        return null;
    }
}

// ==========================================
// RANGE & DAILY AGGREGATION
// ==========================================

function getEarliestDateKey(studyHistory, sleepRecords, playTotals = []) {
    const keys = studyHistory
        .map(day => day.date)
        .filter(Boolean);

    for (const record of sleepRecords) {
        const bedtime = safeDate(record.bedtime);

        if (bedtime) {
            keys.push(getDateKey(bedtime));
        }
    }

    for (const item of playTotals) {
        if (item?.date) keys.push(item.date);
    }

    const today = getDateKey(new Date());

    if (keys.length === 0) {
        return today;
    }

    return keys.sort()[0];
}

function getRangeDateKeys(range, studyHistory, sleepRecords, playTotals = []) {
    const today = new Date();

    today.setHours(0, 0, 0, 0);

    const start = new Date(today);

    if (range === "7d") {
        start.setDate(start.getDate() - 6);

    } else if (range === "30d") {
        start.setDate(start.getDate() - 29);

    } else {
        const earliestKey = getEarliestDateKey(
            studyHistory,
            sleepRecords,
            playTotals
        );

        const earliest = parseDateKey(earliestKey);

        start.setTime(earliest.getTime());
        start.setHours(0, 0, 0, 0);
    }

    const keys = [];
    const cursor = new Date(start);

    while (cursor <= today) {
        keys.push(getDateKey(cursor));
        cursor.setDate(cursor.getDate() + 1);
    }

    return keys;
}

// ==========================================
// SLEEP TIME SPLITTING
// ==========================================

function getSleepOverlapSeconds(dateKey, records, activeSleep) {
    const [year, month, day] = dateKey.split("-").map(Number);

    const dayStart = new Date(
        year,
        month - 1,
        day,
        0, 0, 0, 0
    ).getTime();

    const dayEnd = new Date(
        year,
        month - 1,
        day + 1,
        0, 0, 0, 0
    ).getTime();

    let mainMilliseconds = 0;
    let napMilliseconds = 0;

    function addInterval(startValue, endValue, type) {
        const start = new Date(startValue).getTime();
        const end = new Date(endValue).getTime();

        if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            end <= start
        ) {
            return;
        }

        const overlapStart = Math.max(start, dayStart);
        const overlapEnd = Math.min(end, dayEnd);

        if (overlapEnd <= overlapStart) return;

        if (type === "nap") {
            napMilliseconds += overlapEnd - overlapStart;
        } else {
            mainMilliseconds += overlapEnd - overlapStart;
        }
    }

    for (const record of records) {
        addInterval(
            record.bedtime,
            record.wakeTime,
            record.type === "nap" ? "nap" : "main"
        );
    }

    if (activeSleep) {
        addInterval(
            activeSleep.bedtime,
            activeSleep.wakeTime,
            activeSleep.type
        );
    }

    const mainSeconds = Math.floor(mainMilliseconds / 1000);
    const napSeconds = Math.floor(napMilliseconds / 1000);

    return {
        mainSeconds,
        napSeconds,
        totalSeconds: mainSeconds + napSeconds
    };
}
// ==========================================
// BUILD ANALYTICS DATA
// ==========================================

function buildAnalyticsData(range) {
    const studyHistory = getStudyHistory();
    const sleepRecords = getSleepRecords();
    const allPlayTotals = getPlayDailyTotals();

    const playByDate = new Map(
        allPlayTotals.map(item => [item.date, item.seconds])
    );

    const activeStudy = getActiveStudyPreview();
    const activeSleep = getActiveSleepPreview();

    const dateKeys = getRangeDateKeys(
        range,
        studyHistory,
        sleepRecords,
        allPlayTotals
    );

    const studyByDate = new Map(
        studyHistory.map(day => [day.date, day])
    );

    const rows = dateKeys.map(date => {
        const day = studyByDate.get(date) || {};

        const subjects = {
            ...(day.studySeconds || {})
        };

        let studySeconds = Object.values(subjects)
            .reduce(
                (total, seconds) =>
                    total + Math.max(0, Number(seconds) || 0),
                0
            );

        let breakSeconds = Math.max(
            0,
            Number(day.breakSeconds) || 0
        );

        const focusSessions = Math.max(
            0,
            Number(day.completedSessions) || 0
        );

        // Include active Pomodoro time without double-counting
        // the time already committed to Storage Core.
        if (activeStudy && activeStudy.date === date) {
            if (
                activeStudy.phase === "focus" &&
                activeStudy.subject
            ) {
                subjects[activeStudy.subject] =
                    (subjects[activeStudy.subject] || 0) +
                    activeStudy.seconds;

                studySeconds += activeStudy.seconds;

            } else if (activeStudy.phase === "break") {
                breakSeconds += activeStudy.seconds;
            }
        }

        const sleep = getSleepOverlapSeconds(
            date,
            sleepRecords,
            activeSleep
        );

        return {
            date,
            studySeconds,
            playSeconds: Math.max(0, Number(playByDate.get(date)) || 0),
            breakSeconds,
            focusSessions,
            subjects,
            mainSleepSeconds: sleep.mainSeconds,
            napSeconds: sleep.napSeconds,
            sleepSeconds: sleep.totalSeconds
        };
    });

    // --------------------------------------
    // TOTALS
    // --------------------------------------

    const subjectTotals = {};

    let totalStudySeconds = 0;
    let totalPlaySeconds = 0;
    let totalBreakSeconds = 0;
    let totalSleepSeconds = 0;
    let totalMainSleepSeconds = 0;
    let totalNapSeconds = 0;
    let completedFocusSessions = 0;

    for (const row of rows) {
        totalStudySeconds += row.studySeconds;
        totalPlaySeconds += row.playSeconds;
        totalBreakSeconds += row.breakSeconds;
        totalSleepSeconds += row.sleepSeconds;
        totalMainSleepSeconds += row.mainSleepSeconds;
        totalNapSeconds += row.napSeconds;
        completedFocusSessions += row.focusSessions;

        for (const [subject, seconds] of Object.entries(row.subjects)) {
            subjectTotals[subject] =
                (subjectTotals[subject] || 0) + seconds;
        }
    }

    const subjects = Object.entries(subjectTotals)
        .sort((a, b) => b[1] - a[1]);

    const studyDays = rows.filter(
        row => row.studySeconds > 0
    ).length;

    const sleepDays = rows.filter(
        row => row.sleepSeconds > 0
    ).length;

    const bestStudyDay = rows
        .filter(row => row.studySeconds > 0)
        .reduce(
            (best, row) =>
                !best || row.studySeconds > best.studySeconds
                    ? row
                    : best,
            null
        );

    const bestSleepDay = rows
        .filter(row => row.sleepSeconds > 0)
        .reduce(
            (best, row) =>
                !best || row.sleepSeconds > best.sleepSeconds
                    ? row
                    : best,
            null
        );

    const activeStudyDayAverage = studyDays > 0
        ? Math.round(totalStudySeconds / studyDays)
        : 0;

    // Count completed records that overlap the selected period.
    const sessionsInRange = sleepRecords.filter(record => {
        const bedtime = safeDate(record.bedtime);
        const wakeTime = safeDate(record.wakeTime);

        if (!bedtime || !wakeTime || dateKeys.length === 0) {
            return false;
        }

        const rangeStart = parseDateKey(
            dateKeys[0]
        ).getTime();

        const lastDate = parseDateKey(
            dateKeys[dateKeys.length - 1]
        );

        const rangeEnd = new Date(
            lastDate.getFullYear(),
            lastDate.getMonth(),
            lastDate.getDate() + 1
        ).getTime();

        return (
            wakeTime.getTime() > rangeStart &&
            bedtime.getTime() < rangeEnd
        );
    });

    return {
        range,
        rows,
        subjects,

        metrics: {
            totalStudySeconds,
            totalPlaySeconds,
            totalBreakSeconds,
            totalSleepSeconds,
            totalMainSleepSeconds,
            totalNapSeconds,
            completedFocusSessions,
            sleepSessions: sessionsInRange.length,
            studyDays,
            sleepDays,
            activeStudyDayAverage
        },

        bestStudyDay,
        bestSleepDay,
        topSubject: subjects[0] || null
    };
}

// ==========================================
// CHART BUCKETS
// ==========================================

function getChartBuckets(rows, range) {
    // 7-day and 30-day views use daily columns.
    if (range !== "all" || rows.length <= 45) {
        return rows.map(row => ({
            label: range === "7d"
                ? parseDateKey(row.date).toLocaleDateString(
                    getLocale(),
                    { weekday: "short" }
                )
                : String(parseDateKey(row.date).getDate()),

            date: row.date,
            studySeconds: row.studySeconds,
            playSeconds: row.playSeconds || 0,
            sleepSeconds: row.sleepSeconds,
            mainSleepSeconds: row.mainSleepSeconds,
            napSeconds: row.napSeconds
        }));
    }

    // All-time view groups data by month when history is long.
    const monthly = new Map();

    for (const row of rows) {
        const date = parseDateKey(row.date);

        const key =
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

        if (!monthly.has(key)) {
            monthly.set(key, {
                label: formatMonth(`${key}-01`),
                date: key,
                studySeconds: 0,
                playSeconds: 0,
                sleepSeconds: 0,
                mainSleepSeconds: 0,
                napSeconds: 0
            });
        }

        const bucket = monthly.get(key);

        bucket.studySeconds += row.studySeconds;
        bucket.playSeconds += row.playSeconds || 0;
        bucket.sleepSeconds += row.sleepSeconds;
        bucket.mainSleepSeconds += row.mainSleepSeconds;
        bucket.napSeconds += row.napSeconds;
    }

    return [...monthly.values()];
}

// ==========================================
// CHART RENDERING
// ==========================================

function renderBarChart(
    rows,
    key,
    title,
    description,
    color
) {
    const maximum = Math.max(
        1,
        ...rows.map(row => Number(row[key]) || 0)
    );

    const columns = rows.map((row, index) => {
        const value = Number(row[key]) || 0;

        const percentage = value > 0
            ? Math.max(2, (value / maximum) * 100)
            : 0;

        const label =
            rows.length > 14 &&
            index % 5 !== 0 &&
            index !== rows.length - 1
                ? ""
                : row.label;

        return `
            <div
                title="${escapeHTML(row.label)}: ${escapeHTML(formatDuration(value))}"
                style="
                    min-width:0;
                    display:flex;
                    flex-direction:column;
                    align-items:center;
                    justify-content:flex-end;
                    gap:7px;
                "
            >
                <span style="
                    font-size:10px;
                    color:var(--text-secondary);
                    white-space:nowrap;
                    min-height:12px;
                ">
                    ${label ? escapeHTML(label) : ""}
                </span>

                <div style="
                    width:100%;
                    height:142px;
                    display:flex;
                    align-items:flex-end;
                    justify-content:center;
                    background:var(--bg-hover);
                    border-radius:7px 7px 3px 3px;
                    overflow:hidden;
                ">
                    <div class="analytics-bar-fill" style="
                        width:72%;
                        height:${percentage}%;
                        min-height:${value > 0 ? "3px" : "0"};
                        background:${color};
                        border-radius:6px 6px 0 0;
                        transition:height 0.25s ease;
                    "></div>
                </div>
            </div>
        `;
    }).join("");

    return `
        <section class="card" style="min-width:0">

            <div class="card-title">
                ${escapeHTML(title)}
            </div>

            <p class="empty-note" style="margin-top:6px">
                ${escapeHTML(description)}
            </p>

            <div style="
                overflow-x:auto;
                margin-top:18px;
                padding-bottom:5px;
            ">
                <div style="
                    min-width:${Math.max(100, rows.length * 25)}px;
                    display:grid;
                    grid-template-columns:repeat(${Math.max(1, rows.length)},minmax(0,1fr));
                    gap:6px;
                    align-items:end;
                ">
                    ${columns || `
                        <p class="empty-note">
                            ${escapeHTML(tx(
                                "No data available yet.",
                                "Chưa có dữ liệu."
                            ))}
                        </p>
                    `}
                </div>
            </div>

        </section>
    `;
}
// ==========================================
// SUBJECT + SLEEP DONUT CHARTS
// ==========================================

const ANALYTICS_DONUT_COLORS = [
    "var(--accent)",
    "var(--blue)",
    "var(--purple)",
    "var(--orange)",
    "var(--red)",
    "#78bdb0"
];

function renderDonutChart(segments, centerLabel) {
    const validSegments = segments
        .map((item, index) => {
            const rawValue = Number(item.value);

            return {
                label: String(item.label || ""),
                value: Number.isFinite(rawValue)
                    ? Math.max(0, rawValue)
                    : 0,
                color: item.color ||
                    ANALYTICS_DONUT_COLORS[
                        index % ANALYTICS_DONUT_COLORS.length
                    ]
            };
        })
        .filter(item => item.value > 0);

    const total = validSegments.reduce(
        (sum, item) => sum + item.value,
        0
    );

    if (!Number.isFinite(total) || total <= 0) {
        return `
            <p class="empty-note">
                ${escapeHTML(tx(
                    "No data available for this period.",
                    "Chưa có dữ liệu trong khoảng thời gian này."
                ))}
            </p>
        `;
    }

    let cursor = 0;

    const gradient = validSegments.map(item => {
        const start = (cursor / total) * 100;

        cursor += item.value;

        const end = (cursor / total) * 100;

        return `${item.color} ${start.toFixed(3)}% ${end.toFixed(3)}%`;
    }).join(", ");

    const legend = validSegments.map(item => {
        const percentage = (item.value / total) * 100;

        return `
            <li>
                <span
                    class="analytics-donut-dot"
                    style="background:${item.color}"
                ></span>

                <span class="analytics-donut-name">
                    ${escapeHTML(item.label)}
                </span>

                <strong class="analytics-donut-value">
                    ${escapeHTML(formatDuration(item.value))}
                </strong>

                <small class="analytics-donut-percent">
                    ${percentage.toFixed(1)}%
                </small>
            </li>
        `;
    }).join("");

    const accessibleLabel = validSegments
        .map(item => `${item.label}: ${formatDuration(item.value)}`)
        .join(", ");

    return `
        <div class="analytics-donut-layout">

            <div class="analytics-donut-wrap">

                <div
                    class="analytics-donut"
                    style="--donut-gradient:conic-gradient(${gradient})"
                    role="img"
                    aria-label="${escapeHTML(accessibleLabel)}"
                >

                    <div class="analytics-donut-center">
                        <strong>
                            ${escapeHTML(formatDuration(total))}
                        </strong>

                        <span>
                            ${escapeHTML(centerLabel)}
                        </span>
                    </div>

                </div>

            </div>

            <ul class="analytics-donut-legend">
                ${legend}
            </ul>

        </div>
    `;
}

function renderSubjectBreakdown(subjects) {
    if (!subjects.length) {
        return `
            <div class="empty-note">
                ${escapeHTML(tx(
                    "No study data recorded in this period.",
                    "Chưa có dữ liệu học tập trong khoảng thời gian này."
                ))}
            </div>
        `;
    }

    const visible = subjects
        .slice(0, 5)
        .map(([label, value]) => ({
            label,
            value
        }));

    const remaining = subjects.slice(5).reduce(
        (sum, [, value]) => sum + (Number(value) || 0),
        0
    );

    if (remaining > 0) {
        visible.push({
            label: tx("Other subjects", "Môn khác"),
            value: remaining
        });
    }

    return renderDonutChart(
        visible,
        tx("Study time", "Thời gian học")
    );
}

function renderSleepComposition(mainSleepSeconds, napSeconds) {
    return renderDonutChart([
        {
            label: tx("Main Sleep", "Giấc ngủ chính"),
            value: mainSleepSeconds,
            color: "var(--blue)"
        },
        {
            label: tx("Naps", "Giấc ngủ ngắn"),
            value: napSeconds,
            color: "var(--purple)"
        }
    ], tx("Total sleep", "Tổng thời gian ngủ"));
}

// ==========================================
// DAILY STUDY & SLEEP COMPARISON
// ==========================================

function renderDailyComparison(rows) {
    const visibleRows = rows
        .filter(row =>
            row.studySeconds > 0 ||
            row.sleepSeconds > 0
        )
        .slice(-14)
        .reverse();

    if (visibleRows.length === 0) {
        return `
            <p class="empty-note">
                ${escapeHTML(tx(
                    "No study or sleep activity recorded in this period.",
                    "Chưa có hoạt động học tập hoặc giấc ngủ trong khoảng thời gian này."
                ))}
            </p>
        `;
    }

    return visibleRows.map(row => `
        <div style="
            display:grid;
            grid-template-columns:minmax(78px,1fr) minmax(0,2fr) minmax(0,2fr);
            gap:10px;
            align-items:center;
            padding:12px 0;
            border-bottom:1px solid var(--border);
        ">

            <strong style="font-size:12px">
                ${escapeHTML(formatDate(
                    row.date,
                    { weekday: true }
                ))}
            </strong>

            <div style="min-width:0">
                <div class="empty-note" style="
                    font-size:11px;
                    margin-bottom:5px;
                ">
                    ${escapeHTML(tx("Study", "Học tập"))}
                </div>

                <strong style="
                    font-size:12px;
                    color:var(--accent);
                ">
                    ${escapeHTML(formatDuration(row.studySeconds))}
                </strong>
            </div>

            <div style="min-width:0">
                <div class="empty-note" style="
                    font-size:11px;
                    margin-bottom:5px;
                ">
                    ${escapeHTML(tx("Sleep", "Giấc ngủ"))}
                </div>

                <strong style="font-size:12px">
                    ${escapeHTML(formatDuration(row.sleepSeconds))}
                </strong>
            </div>

        </div>
    `).join("");
}

// ==========================================
// HIGHLIGHTS
// ==========================================

function renderHighlight(title, value, description) {
    return `
        <div class="card">

            <div class="card-title">
                ${escapeHTML(title)}
            </div>

            <div class="stat-value" style="
                font-size:clamp(20px,3vw,26px);
                margin-top:10px;
                color:var(--accent);
            ">
                ${escapeHTML(value)}
            </div>

            <p class="stat-description" style="margin-top:7px">
                ${escapeHTML(description)}
            </p>

        </div>
    `;
}

function renderInsights(data) {
    const bestStudy = data.bestStudyDay
        ? formatDuration(data.bestStudyDay.studySeconds)
        : "--";

    const bestStudyDescription = data.bestStudyDay
        ? formatDate(data.bestStudyDay.date, { year: true })
        : tx("No study data yet", "Chưa có dữ liệu học tập");

    const bestSleep = data.bestSleepDay
        ? formatDuration(data.bestSleepDay.sleepSeconds)
        : "--";

    const bestSleepDescription = data.bestSleepDay
        ? formatDate(data.bestSleepDay.date, { year: true })
        : tx("No sleep data yet", "Chưa có dữ liệu giấc ngủ");

    const topSubject = data.topSubject
        ? data.topSubject[0]
        : "--";

    const topSubjectDescription = data.topSubject
        ? formatDuration(data.topSubject[1])
        : tx("No subject data yet", "Chưa có dữ liệu môn học");

    return `
        <section style="margin-top:26px">

            <div class="page-heading">
                <h2>
                    ${escapeHTML(tx("Highlights", "Điểm nổi bật"))}
                </h2>

                <p>
                    ${escapeHTML(tx(
                        "A quick look at the most notable activity in this period.",
                        "Tổng quan nhanh về những dữ liệu nổi bật trong khoảng thời gian này."
                    ))}
                </p>
            </div>

            <div class="stats-grid" style="margin-top:14px">

                ${renderHighlight(
                    tx("Longest Study Day", "Ngày học nhiều nhất"),
                    bestStudy,
                    bestStudyDescription
                )}

                ${renderHighlight(
                    tx("Longest Sleep Day", "Ngày ngủ nhiều nhất"),
                    bestSleep,
                    bestSleepDescription
                )}

                ${renderHighlight(
                    tx("Top Subject", "Môn học nhiều nhất"),
                    topSubject,
                    topSubjectDescription
                )}

            </div>

        </section>
    `;
}
// ==========================================
// STUDY VS PLAY ANALYTICS (P04)
// ==========================================

function getPreviousPlayAndStudyTotals(range, currentRows) {
    if (range === "all" || !currentRows.length) return null;

    const dayCount = range === "7d" ? 7 : 30;
    const currentStart = parseDateKey(currentRows[0].date);
    const previousEnd = new Date(currentStart);
    previousEnd.setDate(previousEnd.getDate() - 1);

    const previousStart = new Date(previousEnd);
    previousStart.setDate(previousStart.getDate() - (dayCount - 1));

    const from = getDateKey(previousStart);
    const to = getDateKey(previousEnd);

    const previousStudyByDate = new Map(
        getStudyHistory().map(day => [day.date, day])
    );

    let previousStudySeconds = 0;

    for (
        const cursor = new Date(previousStart);
        cursor <= previousEnd;
        cursor.setDate(cursor.getDate() + 1)
    ) {
        const day = previousStudyByDate.get(getDateKey(cursor));

        previousStudySeconds += Object.values(day?.studySeconds || {})
            .reduce(
                (sum, value) => sum + Math.max(0, Number(value) || 0),
                0
            );
    }

    const previousPlaySeconds = getPlayDailyTotals({ from, to })
        .reduce(
            (sum, item) => sum + Math.max(0, Number(item.seconds) || 0),
            0
        );

    return {
        previousStudySeconds,
        previousPlaySeconds
    };
}

function formatPeriodChange(current, previous) {
    if (previous <= 0) {
        return current > 0
            ? tx("New activity", "Hoạt động mới")
            : tx("No change", "Không thay đổi");
    }

    const percentage = ((current - previous) / previous) * 100;
    const rounded = Math.round(percentage);
    const sign = rounded > 0 ? "+" : "";

    return `${sign}${rounded}%`;
}

function getPlayGameBreakdown(from, to) {
    const games = getGames({ includeArchived: true });

    return games
        .map(game => {
            const seconds = getPlayDailyTotals({
                from,
                to,
                gameId: game.id
            }).reduce(
                (sum, item) => sum + Math.max(0, Number(item.seconds) || 0),
                0
            );

            return {
                id: game.id,
                name: game.name,
                archived: game.archived === true,
                seconds
            };
        })
        .filter(game => game.seconds > 0)
        .sort((a, b) => b.seconds - a.seconds);
}

function renderStudyPlayAnalytics(data, range) {
    const rows = data.rows;
    const metrics = data.metrics;
    const firstDate = rows[0]?.date || getDateKey(new Date());
    const lastDate = rows[rows.length - 1]?.date || getDateKey(new Date());

    const comparison = getPreviousPlayAndStudyTotals(range, rows);
    const combinedSeconds =
        metrics.totalStudySeconds + metrics.totalPlaySeconds;

    const studyShare = combinedSeconds > 0
        ? metrics.totalStudySeconds / combinedSeconds * 100
        : 0;

    const playShare = combinedSeconds > 0
        ? metrics.totalPlaySeconds / combinedSeconds * 100
        : 0;

    const games = getPlayGameBreakdown(firstDate, lastDate);
    const maximumGameSeconds = Math.max(
        1,
        ...games.map(game => game.seconds)
    );

    const playChartBuckets = getChartBuckets(rows, range);

    return `
        <section class="analytics-block">
            <div class="page-heading">
                <h2>${escapeHTML(tx("Study & Play", "Học tập & Giải trí"))}</h2>
                <p>${escapeHTML(tx(
                    "A neutral overview of your recorded study and play time.",
                    "Tổng quan trung lập về thời gian học tập và giải trí đã ghi nhận."
                ))}</p>
            </div>

            <div class="analytics-chart-pair">
                <section class="card">
                    <div class="card-title">
                        ${escapeHTML(tx("TIME DISTRIBUTION", "PHÂN BỔ THỜI GIAN"))}
                    </div>

                    <h3>${escapeHTML(tx("Study vs Play", "Study và Play"))}</h3>

                    <p class="empty-note">
                        ${escapeHTML(tx(
                            "Share of combined recorded Study and Play time.",
                            "Tỷ trọng trên tổng thời gian Study và Play đã ghi nhận."
                        ))}
                    </p>

                    <div style="
                        display:flex;
                        height:13px;
                        overflow:hidden;
                        border-radius:99px;
                        background:var(--bg-hover);
                        margin-top:18px;
                    ">
                        <div style="
                            width:${studyShare}%;
                            background:var(--accent);
                            transition:width .25s ease;
                        "></div>
                        <div style="
                            width:${playShare}%;
                            background:var(--blue);
                            transition:width .25s ease;
                        "></div>
                    </div>

                    <div style="
                        display:grid;
                        grid-template-columns:repeat(2,minmax(0,1fr));
                        gap:12px;
                        margin-top:15px;
                    ">
                        <div>
                            <div style="font-size:12px;color:var(--text-secondary)">
                                <span style="color:var(--accent)">●</span>
                                ${escapeHTML(tx("Study", "Học tập"))}
                            </div>
                            <strong style="display:block;margin-top:5px">
                                ${studyShare.toFixed(1)}%
                            </strong>
                            <span class="stat-description">
                                ${escapeHTML(formatDuration(metrics.totalStudySeconds))}
                            </span>
                        </div>

                        <div>
                            <div style="font-size:12px;color:var(--text-secondary)">
                                <span style="color:var(--blue)">●</span>
                                ${escapeHTML(tx("Play", "Giải trí"))}
                            </div>
                            <strong style="display:block;margin-top:5px">
                                ${playShare.toFixed(1)}%
                            </strong>
                            <span class="stat-description">
                                ${escapeHTML(formatDuration(metrics.totalPlaySeconds))}
                            </span>
                        </div>
                    </div>
                </section>

                <section class="card">
                    <div class="card-title">
                        ${escapeHTML(tx("RECORDED TIME", "THỜI GIAN ĐÃ GHI NHẬN"))}
                    </div>

                    <h3>${escapeHTML(tx("Study and Play totals", "Tổng thời gian Study và Play"))}</h3>

                    <div style="
                        display:grid;
                        grid-template-columns:repeat(2,minmax(0,1fr));
                        gap:12px;
                        margin-top:18px;
                    ">
                        <div>
                            <div class="stat-description">
                                ${escapeHTML(tx("Study", "Học tập"))}
                            </div>
                            <div class="stat-value" style="font-size:clamp(19px,3vw,26px)">
                                ${escapeHTML(formatDuration(metrics.totalStudySeconds))}
                            </div>
                        </div>
                        <div>
                            <div class="stat-description">
                                ${escapeHTML(tx("Play", "Giải trí"))}
                            </div>
                            <div class="stat-value" style="font-size:clamp(19px,3vw,26px)">
                                ${escapeHTML(formatDuration(metrics.totalPlaySeconds))}
                            </div>
                        </div>
                    </div>

                    ${comparison ? `
                        <div style="
                            display:grid;
                            grid-template-columns:repeat(2,minmax(0,1fr));
                            gap:12px;
                            border-top:1px solid var(--border);
                            margin-top:16px;
                            padding-top:14px;
                        ">
                            <div>
                                <div class="stat-description">
                                    ${escapeHTML(tx("Study vs previous period", "Study so với kỳ trước"))}
                                </div>
                                <strong>${escapeHTML(formatPeriodChange(
                                    metrics.totalStudySeconds,
                                    comparison.previousStudySeconds
                                ))}</strong>
                            </div>
                            <div>
                                <div class="stat-description">
                                    ${escapeHTML(tx("Play vs previous period", "Play so với kỳ trước"))}
                                </div>
                                <strong>${escapeHTML(formatPeriodChange(
                                    metrics.totalPlaySeconds,
                                    comparison.previousPlaySeconds
                                ))}</strong>
                            </div>
                        </div>
                    ` : `
                        <p class="empty-note" style="margin-top:15px">
                            ${escapeHTML(tx(
                                "Period comparison is available for 7-day and 30-day views.",
                                "So sánh với kỳ trước có trong chế độ 7 ngày và 30 ngày."
                            ))}
                        </p>
                    `}
                </section>
            </div>
                        <section class="card" style="margin-top:16px">
                <div class="card-title">
                    ${escapeHTML(tx("DAILY PLAY ACTIVITY", "THỜI GIAN PLAY THEO NGÀY"))}
                </div>
                <h3>${escapeHTML(tx("Play time trend", "Xu hướng thời gian Play"))}</h3>
                <p class="empty-note">
                    ${escapeHTML(tx(
                        "Completed Play sessions, grouped by the local calendar day.",
                        "Các phiên Play đã hoàn thành, được chia theo ngày trên lịch địa phương."
                    ))}
                </p>
                <div style="margin-top:12px">
                    ${renderBarChart(
                        playChartBuckets,
                        "playSeconds",
                        tx("Play Time", "Thời gian Play"),
                        tx(
                            "Only completed Play sessions are included.",
                            "Chỉ tính các phiên Play đã hoàn thành."
                        ),
                        "var(--blue)"
                    )}
                </div>
            </section>

            <section class="card" style="margin-top:16px">
                <div class="card-title">
                    ${escapeHTML(tx("GAME BREAKDOWN", "PHÂN BỔ THEO GAME"))}
                </div>
                <h3>${escapeHTML(tx("Time by game", "Thời gian theo game"))}</h3>

                ${games.length ? `
                    <div style="display:flex;flex-direction:column;gap:15px;margin-top:16px">
                        ${games.map(game => `
                            <div>
                                <div style="
                                    display:flex;
                                    justify-content:space-between;
                                    align-items:flex-start;
                                    gap:12px;
                                    margin-bottom:7px;
                                ">
                                    <div style="min-width:0">
                                        <strong style="overflow-wrap:anywhere">
                                            ${escapeHTML(game.name)}
                                        </strong>
                                        ${game.archived ? `
                                            <span class="stat-description">
                                                · ${escapeHTML(tx("Archived", "Đã lưu trữ"))}
                                            </span>
                                        ` : ""}
                                    </div>
                                    <strong style="white-space:nowrap">
                                        ${escapeHTML(formatDuration(game.seconds))}
                                    </strong>
                                </div>

                                <div style="
                                    height:8px;
                                    border-radius:99px;
                                    background:var(--bg-hover);
                                    overflow:hidden;
                                ">
                                    <div style="
                                        width:${game.seconds / maximumGameSeconds * 100}%;
                                        height:100%;
                                        border-radius:99px;
                                        background:var(--blue);
                                    "></div>
                                </div>
                            </div>
                        `).join("")}
                    </div>
                ` : `
                    <p class="empty-note" style="margin-top:12px">
                        ${escapeHTML(tx(
                            "No completed Play sessions in this period.",
                            "Không có phiên Play đã hoàn thành trong khoảng thời gian này."
                        ))}
                    </p>
                `}
            </section>

            <p class="empty-note" style="margin-top:10px;line-height:1.6">
                ${escapeHTML(tx(
                    "Study and Play are shown as separate recorded activities. This comparison does not label either activity as good or bad.",
                    "Study và Play được hiển thị như hai hoạt động riêng biệt đã ghi nhận. Phần so sánh này không đánh giá hoạt động nào là tốt hay xấu."
                ))}
            </p>
        </section>
    `;
}

// ==========================================
// DASHBOARD RENDERING
// ==========================================

export function renderAnalyticsPage(range = selectedRange) {
    selectedRange = ["7d", "30d", "all"].includes(range)
        ? range
        : "7d";

    const data = buildAnalyticsData(selectedRange);
    const buckets = getChartBuckets(data.rows, selectedRange);
    const metrics = data.metrics;

    const rangeLabels = {
        "7d": tx("Last 7 days", "7 ngày qua"),
        "30d": tx("Last 30 days", "30 ngày qua"),
        "all": tx("All time", "Toàn bộ thời gian")
    };

    const dailyChartDescription =
        selectedRange === "all" && data.rows.length > 45
            ? tx(
                "Monthly totals across your recorded history.",
                "Tổng theo tháng trong toàn bộ lịch sử đã ghi nhận."
            )
            : tx(
                "Daily totals in the selected period.",
                "Tổng thời gian từng ngày trong khoảng đã chọn."
            );

    return `
        <section id="restart-analytics-page">

            <section class="page-heading">

                <h1>
                    ${escapeHTML(tx(
                        "Analytics Dashboard",
                        "Bảng phân tích dữ liệu"
                    ))}
                </h1>

                <p>
                    ${escapeHTML(tx(
                        "Turn your study and sleep records into a clearer picture of your progress.",
                        "Biến dữ liệu học tập và giấc ngủ thành bức tranh rõ ràng hơn về tiến trình của Cún."
                    ))}
                </p>

            </section>

            <!-- RANGE FILTER -->

            <section class="card" style="margin-top:20px">

                <div style="
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    gap:14px;
                    flex-wrap:wrap;
                ">

                    <div>
                        <div class="card-title">
                            ${escapeHTML(tx("REPORT PERIOD", "KHOẢNG THỜI GIAN"))}
                        </div>

                        <p class="empty-note" style="margin-top:5px">
                            ${escapeHTML(tx(
                                "Choose the period you want to analyze.",
                                "Chọn khoảng thời gian Cún muốn phân tích."
                            ))}
                        </p>
                    </div>

                    <select
                        class="subject-select"
                        id="analytics-range"
                        style="width:auto;min-width:160px"
                    >
                        <option
                            value="7d"
                            ${selectedRange === "7d" ? "selected" : ""}
                        >
                            ${escapeHTML(rangeLabels["7d"])}
                        </option>

                        <option
                            value="30d"
                            ${selectedRange === "30d" ? "selected" : ""}
                        >
                            ${escapeHTML(rangeLabels["30d"])}
                        </option>

                        <option
                            value="all"
                            ${selectedRange === "all" ? "selected" : ""}
                        >
                            ${escapeHTML(rangeLabels.all)}
                        </option>
                    </select>

                </div>

            </section>

            <!-- OVERVIEW -->

            <section class="analytics-overview">

                <div class="page-heading">
                    <h2>${escapeHTML(tx("Overview", "Tổng quan"))}</h2>
                    <p>${escapeHTML(rangeLabels[selectedRange])}</p>
                </div>

                <section class="stats-grid" style="margin-top:14px">

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Total Study Time", "Tổng thời gian học"))}
                        </div>

                        <div class="stat-value">
                            ${escapeHTML(formatDuration(metrics.totalStudySeconds))}
                        </div>

                        <div class="stat-description">
                            ${escapeHTML(tx("Across all subjects", "Tất cả các môn học"))}
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Focus Sessions", "Phiên tập trung"))}
                        </div>

                        <div class="stat-value">
                            ${metrics.completedFocusSessions}
                        </div>

                        <div class="stat-description">
                            ${escapeHTML(tx("Completed study sessions", "Phiên học đã hoàn thành"))}
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Total Sleep Time", "Tổng thời gian ngủ"))}
                        </div>

                        <div class="stat-value">
                            ${escapeHTML(formatDuration(metrics.totalSleepSeconds))}
                        </div>

                        <div class="stat-description">
                            ${escapeHTML(tx("Main Sleep + Naps", "Giấc ngủ chính + Giấc ngủ ngắn"))}
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Recorded Sleep Sessions", "Phiên ngủ đã ghi nhận"))}
                        </div>

                        <div class="stat-value">
                            ${metrics.sleepSessions}
                        </div>

                        <div class="stat-description">
                            ${escapeHTML(tx("Completed sleep records", "Bản ghi giấc ngủ đã hoàn thành"))}
                        </div>
                    </div>

                </section>

            </section>

            <!-- STUDY VS PLAY (P04) -->

            ${renderStudyPlayAnalytics(data, selectedRange)}

            <!-- STUDY CHARTS -->

            <section class="analytics-block">

                <div class="page-heading">
                    <h2>${escapeHTML(tx("Study Analytics", "Phân tích học tập"))}</h2>

                    <p>${escapeHTML(tx(
                        "Follow study time over the selected period and see how it is divided across subjects.",
                        "Theo dõi thời gian học trong giai đoạn đã chọn và xem thời gian được phân bổ theo môn học."
                    ))}</p>
                </div>

                <div class="analytics-chart-pair">

                    ${renderBarChart(
                        buckets,
                        "studySeconds",
                        tx("Study Time", "Thời gian học"),
                        dailyChartDescription,
                        "var(--accent)"
                    )}
                                        <section class="card analytics-donut-panel">

                        <div class="card-title">
                            ${escapeHTML(tx("SUBJECT MIX", "PHÂN BỔ MÔN HỌC"))}
                        </div>

                        <h3>
                            ${escapeHTML(tx(
                                "Study Time by Subject",
                                "Thời gian học theo môn"
                            ))}
                        </h3>

                        <p class="empty-note">
                            ${escapeHTML(tx(
                                "Share of recorded study time",
                                "Tỷ trọng thời gian học đã ghi nhận"
                            ))}
                        </p>

                        ${renderSubjectBreakdown(data.subjects)}

                    </section>

                </div>

            </section>

            <!-- SLEEP CHARTS -->

            <section class="analytics-block">

                <div class="page-heading">
                    <h2>${escapeHTML(tx("Sleep Analytics", "Phân tích giấc ngủ"))}</h2>

                    <p>${escapeHTML(tx(
                        "Track total sleep over time and compare Main Sleep with Naps.",
                        "Theo dõi tổng thời gian ngủ và so sánh giấc ngủ chính với giấc ngủ ngắn."
                    ))}</p>
                </div>

                <div class="analytics-chart-pair">

                    ${renderBarChart(
                        buckets,
                        "sleepSeconds",
                        tx("Total Sleep", "Tổng thời gian ngủ"),
                        dailyChartDescription,
                        "var(--blue)"
                    )}

                    <section class="card analytics-donut-panel">

                        <div class="card-title">
                            ${escapeHTML(tx("SLEEP COMPOSITION", "CƠ CẤU GIẤC NGỦ"))}
                        </div>

                        <h3>
                            ${escapeHTML(tx(
                                "Main Sleep & Naps",
                                "Giấc ngủ chính & ngủ ngắn"
                            ))}
                        </h3>

                        <p class="empty-note">
                            ${escapeHTML(tx(
                                "Share of total recorded sleep",
                                "Tỷ trọng trên tổng thời gian ngủ đã ghi nhận"
                            ))}
                        </p>

                        ${renderSleepComposition(
                            metrics.totalMainSleepSeconds,
                            metrics.totalNapSeconds
                        )}

                    </section>

                </div>

                <div class="stats-grid analytics-sleep-totals">

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Main Sleep", "Giấc ngủ chính"))}
                        </div>

                        <div class="stat-value">
                            ${escapeHTML(formatDuration(metrics.totalMainSleepSeconds))}
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">
                            ${escapeHTML(tx("Naps", "Giấc ngủ ngắn"))}
                        </div>

                        <div class="stat-value">
                            ${escapeHTML(formatDuration(metrics.totalNapSeconds))}
                        </div>
                    </div>

                </div>

            </section>

            <!-- STUDY VS SLEEP -->

            <section class="card analytics-comparison-card">

                <div class="card-title">
                    ${escapeHTML(tx("STUDY & SLEEP", "HỌC TẬP & GIẤC NGỦ"))}
                </div>

                <h2 style="margin-top:8px">
                    ${escapeHTML(tx("Daily Comparison", "Đối chiếu theo ngày"))}
                </h2>

                <p class="empty-note" style="
                    margin-top:6px;
                    line-height:1.6;
                ">
                    ${escapeHTML(tx(
                        "Compare recorded study and sleep time side by side. This is a view of your data, not a measure of cause and effect.",
                        "Đặt thời gian học và ngủ cạnh nhau để quan sát. Đây là cách xem dữ liệu, không phải kết luận về quan hệ nhân quả."
                    ))}
                </p>

                <div style="margin-top:10px">
                    ${renderDailyComparison(data.rows)}
                </div>

            </section>

            <!-- HIGHLIGHTS -->

            ${renderInsights(data)}

            <!-- PERIOD DETAILS -->

            <section class="card analytics-period-details">

                <div class="card-title">
                    ${escapeHTML(tx("DATA SUMMARY", "TÓM TẮT DỮ LIỆU"))}
                </div>

                <h2 style="margin-top:8px">
                    ${escapeHTML(tx(
                        "Your activity in this period",
                        "Hoạt động trong khoảng thời gian này"
                    ))}
                </h2>

                <div style="
                    display:grid;
                    grid-template-columns:repeat(auto-fit,minmax(150px,1fr));
                    gap:14px;
                    margin-top:16px;
                ">

                    <div>
                        <div class="card-title">
                            ${escapeHTML(tx("Days with study", "Ngày có học tập"))}
                        </div>

                        <div class="stat-value">
                            ${metrics.studyDays}
                        </div>
                    </div>

                    <div>
                        <div class="card-title">
                            ${escapeHTML(tx("Days with sleep", "Ngày có giấc ngủ"))}
                        </div>

                        <div class="stat-value">
                            ${metrics.sleepDays}
                        </div>
                    </div>

                    <div>
                        <div class="card-title">
                            ${escapeHTML(tx("Break Time", "Thời gian nghỉ"))}
                        </div>

                        <div class="stat-value" style="font-size:21px">
                            ${escapeHTML(formatDuration(metrics.totalBreakSeconds))}
                        </div>
                    </div>

                    <div>
                        <div class="card-title">
                            ${escapeHTML(tx(
                                "Avg. Study on Active Days",
                                "Học trung bình mỗi ngày có học"
                            ))}
                        </div>

                        <div class="stat-value" style="font-size:21px">
                            ${escapeHTML(formatDuration(metrics.activeStudyDayAverage))}
                        </div>
                    </div>

                </div>

                <p class="empty-note" style="
                    margin-top:16px;
                    line-height:1.6;
                ">
                    ${escapeHTML(tx(
                        "Only recorded data is included. Days without records are not treated as zero-sleep or zero-study insights.",
                        "Chỉ dữ liệu đã ghi nhận mới được tính. Ngày chưa có bản ghi không bị xem là ngày không học hoặc không ngủ."
                    ))}
                </p>

            </section>

            <div class="analytics-refresh-row">
                <button
                    class="secondary-button"
                    id="analytics-refresh"
                >
                    ${escapeHTML(tx("Refresh Analytics", "Làm mới phân tích"))}
                </button>
            </div>

        </section>
    `;
}
// ==========================================
// BIND EVENTS
// ==========================================

export function bindAnalyticsPage() {
    const rangeSelect = document.querySelector("#analytics-range");
    const refreshButton = document.querySelector("#analytics-refresh");
    const pageContent = document.querySelector(".page-content");

    function refreshPage() {
        if (!pageContent) return;

        pageContent.innerHTML = renderAnalyticsPage(selectedRange);

        bindAnalyticsPage();
    }

    rangeSelect?.addEventListener("change", () => {
        selectedRange = rangeSelect.value;
        refreshPage();
    });

    refreshButton?.addEventListener("click", refreshPage);
}