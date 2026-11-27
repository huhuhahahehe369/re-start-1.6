// ==========================================
// RE:START 1.6
// INSIGHTS ONLY
// AI CHAT REMOVED
// ==========================================

import * as Dashboard from "./insights-dashboard.js";

// Support both dashboard export naming conventions.
const renderDashboard =
    Dashboard.renderInsightsDashboard ||
    Dashboard.renderInsightsPage;

const bindDashboard =
    Dashboard.bindInsightsDashboard ||
    Dashboard.bindInsightsPage;

// Validate dashboard modules.
if (
    typeof renderDashboard !== "function" ||
    typeof bindDashboard !== "function"
) {
    throw new Error(
        "Insights dashboard exports are missing. " +
        "Check pages/insights-dashboard.js."
    );
}

// ==========================================
// RENDER INSIGHTS PAGE
// ==========================================

export function renderInsightsPage() {
    return renderDashboard();
}

// ==========================================
// BIND INSIGHTS EVENTS
// ==========================================

export function bindInsightsPage() {
    bindDashboard();
}