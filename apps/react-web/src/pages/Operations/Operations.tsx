import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import "./operations.css";

const API_BASE = import.meta.env.VITE_OPERATIONS_API_URL || "http://localhost:4003";

type TabId = "incidents" | "approvals" | "notifications" | "history" | "reports";

interface AuthSession {
  token: string;
  userId: string;
  role: string;
}

interface MovePreview {
  sessionId: string;
  fromRoomId: string;
  toRoomId: string;
  startAt: string;
  endAt: string;
}

interface RecommendationPlan {
  recoveryPlanId: string;
  candidateId: string | null;
  scenarioRevision: number;
  validationStatus: string;
  isMockValidation: boolean;
  explanation: string;
  planHash: string;
  moves: MovePreview[];
}

interface RecoveryCase {
  caseId: string;
  disruptionId: string;
  scenarioId: string;
  scenarioRevision: number;
  priority: string;
  status: string;
  constraintSyncStatus: string;
  applicationId: string | null;
  applicationStatus?: string | null;
  reconciling?: boolean;
  version: number;
  createdAt: string;
}

interface NotificationItem {
  notificationId: string;
  caseId: string;
  recipientId: string;
  title: string;
  message: string;
  deliveryStatus: string;
  read: boolean;
  attempts: number;
  createdAt: string;
}

interface AuditEntry {
  auditId: string;
  caseId: string;
  eventType: string;
  actorId: string;
  traceId: string | null;
  oldStatus: string | null;
  newStatus: string | null;
  createdAt: string;
}

interface OperationalReport {
  summary: {
    totalDisruptions: number;
    totalCases: number;
    openBacklogCount: number;
    appliedCases: number;
    rejectedCases: number;
    noSolutionCases: number;
    failedCases: number;
    appliedRecoveryRate: number | null;
    applicationSuccessRate: number | null;
  };
  disruptionsByType: Record<string, number>;
  disruptionsByPriority: Record<string, number>;
  notifications: {
    total: number;
    delivered: number;
    failed: number;
    deliveryRate: number | null;
  };
}

function decodeJwtSummary(token: string): { userId: string; role: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64)) as { sub?: string; role?: string; roles?: string[] };
    const rawRole = payload.role || payload.roles?.[0] || "";
    const role = rawRole.toLowerCase().replace(/^role_/, "");
    const userId = payload.sub || "";
    if (!userId || !role) return null;
    return { userId, role };
  } catch {
    return null;
  }
}

function formatRate(rate: number | null) {
  return rate === null ? "N/A" : `${Math.round(rate * 100)}%`;
}

function colomboTimestamp(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return null;
  const local = value.length === 16 ? `${value}:00` : value;
  const timestamp = `${local}+05:30`;
  const milliseconds = Date.parse(timestamp);
  if (!Number.isFinite(milliseconds)) return null;
  // Round-trip the declared offset so invalid calendar dates cannot roll forward.
  return new Date(milliseconds + 330 * 60 * 1000).toISOString().slice(0, 19) === local ? timestamp : null;
}

function recordedReport(value: unknown): value is OperationalReport {
  const object = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const count = (item: unknown) => Number.isSafeInteger(item) && Number(item) >= 0;
  const rate = (item: unknown) => item === null || typeof item === "number" && Number.isFinite(item) && item >= 0 && item <= 1;
  if (!object(value) || !object(value.summary) || !object(value.notifications)
      || !object(value.disruptionsByType) || !object(value.disruptionsByPriority)) return false;
  const summary = value.summary;
  const notifications = value.notifications;
  return ["totalDisruptions", "totalCases", "openBacklogCount", "appliedCases", "rejectedCases", "noSolutionCases", "failedCases"]
    .every(key => count(summary[key])) && rate(summary.appliedRecoveryRate) && rate(summary.applicationSuccessRate)
    && ["total", "delivered", "failed"].every(key => count(notifications[key])) && rate(notifications.deliveryRate)
    && Object.values(value.disruptionsByType).every(count) && Object.values(value.disruptionsByPriority).every(count);
}

export default function Operations() {
  const [activeTab, setActiveTab] = useState<TabId>("incidents");
  const [session, setSession] = useState<AuthSession | null>(null);
  const [selectedDemoRole, setSelectedDemoRole] = useState("admin");
  const [manualToken, setManualToken] = useState("");

  const [cases, setCases] = useState<RecoveryCase[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>("");
  const [plans, setPlans] = useState<RecommendationPlan[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [report, setReport] = useState<OperationalReport | null>(null);

  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [decisionReason, setDecisionReason] = useState("Lecturer and group are available in the proposed slot.");
  const [banner, setBanner] = useState<{ kind: "info" | "warn" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const dashboardRequest = useRef(0);
  const detailsRequest = useRef(0);

  const [formType, setFormType] = useState("lecturer_unavailable");
  const [formPriority, setFormPriority] = useState("high");
  const [formScenarioId, setFormScenarioId] = useState("");
  const [formRevision, setFormRevision] = useState("");
  const [formSessionId, setFormSessionId] = useState("");
  const [formEntityId, setFormEntityId] = useState("");
  const [formStart, setFormStart] = useState("");
  const [formEnd, setFormEnd] = useState("");
  const [formDescription, setFormDescription] = useState("");

  const authHeaders = useCallback((): Record<string, string> => {
    return session?.token ? { Authorization: `Bearer ${session.token}` } : {};
  }, [session]);

  const requestDevSession = useCallback(async (role: string) => {
    try {
      const res = await fetch(`${API_BASE}/operations/auth/dev-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, userId: role === "lecturer" ? "L001" : `${role}-01` })
      });
      if (!res.ok) {
        setBanner({
          kind: "warn",
          text: "Mock dev-token issuer is disabled in live mode. Paste a Platform JWT Bearer token instead."
        });
        return;
      }
      const data = (await res.json()) as { token: string; userId: string; role: string };
      setSession({ token: data.token, userId: data.userId, role: data.role });
      setBanner({ kind: "info", text: `Signed in with verified '${data.role}' JWT (${data.userId}).` });
    } catch {
      setBanner({ kind: "error", text: "Unable to request a development session. Check Operations and try again." });
    }
  }, []);

  const applyManualJwt = () => {
    const cleaned = manualToken.trim().replace(/^Bearer\s+/i, "");
    const summary = decodeJwtSummary(cleaned);
    if (!summary) {
      setBanner({ kind: "error", text: "Invalid JWT format. Provide a valid signed Bearer token." });
      return;
    }
    setSession({ token: cleaned, userId: summary.userId, role: summary.role });
    setManualToken("");
    setBanner({ kind: "info", text: `Loaded Bearer token for ${summary.userId} (${summary.role}).` });
  };

  const loadDashboardData = useCallback(async () => {
    const requestId = ++dashboardRequest.current;
    detailsRequest.current++;
    setLoading(true);
    setDashboardError(null);
    setDetailsError(null); setDetailsLoading(false);
    setCases([]); setPlans([]); setHistory([]); setReport(null); setNotifications([]);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (priorityFilter) params.set("priority", priorityFilter);

      const requests: [Promise<Response>, Promise<Response>, Promise<Response | null>] = [
        fetch(`${API_BASE}/operations/recovery-cases?${params.toString()}`),
        fetch(`${API_BASE}/operations/reports`),
        session?.token
          ? fetch(`${API_BASE}/operations/notifications`, { headers: authHeaders() })
          : Promise.resolve(null)
      ];

      const [casesRes, reportRes, notifRes] = await Promise.all(requests);
      if (!casesRes.ok) throw new Error("Operations service returned an error.");
      if (notifRes && !notifRes.ok) throw new Error("Notifications are unavailable.");

      const casesData = (await casesRes.json()) as { items?: RecoveryCase[] };
      const reportBody: unknown = reportRes.ok ? await reportRes.json() : null;
      const reportData = recordedReport(reportBody) ? reportBody : null;
      const notifData =
        notifRes && notifRes.ok ? ((await notifRes.json()) as { items?: NotificationItem[] }) : { items: [] };

      if (!Array.isArray(casesData?.items) || !casesData.items.every(item => item && typeof item.caseId === "string")) {
        throw new Error("Unexpected recovery case response.");
      }
      if (!Array.isArray(notifData?.items)) throw new Error("Unexpected notification response.");
      if (requestId !== dashboardRequest.current) return;
      setCases(casesData.items);
      setNotifications(notifData.items || []);
      setReport(reportData);
      setSelectedCaseId(previous => casesData.items!.some(item => item.caseId === previous)
        ? previous : casesData.items![0]?.caseId ?? "");
    } catch {
      if (requestId !== dashboardRequest.current) return;
      setCases([]); setSelectedCaseId(""); setPlans([]); setHistory([]); setReport(null); setNotifications([]);
      setDashboardError("Operations records could not be loaded. Check the Operations service and retry. No demonstration cases have been substituted.");
    } finally {
      if (requestId === dashboardRequest.current) setLoading(false);
    }
  }, [statusFilter, priorityFilter, session, authHeaders]);

  const loadSelectedCaseDetails = useCallback(async (caseId: string) => {
    const requestId = ++detailsRequest.current;
    setPlans([]); setHistory([]); setDetailsError(null);
    if (!caseId) { setDetailsLoading(false); return; }
    setDetailsLoading(true);
    try {
      const [recRes, histRes] = await Promise.all([
        fetch(`${API_BASE}/operations/cases/${caseId}/recommendations`, { headers: authHeaders() }),
        fetch(`${API_BASE}/operations/cases/${caseId}/history`)
      ]);
      if (!recRes.ok || !histRes.ok) throw new Error("Case details are unavailable.");
      const recData = (await recRes.json()) as { plans?: RecommendationPlan[] };
      const histData = (await histRes.json()) as { items?: AuditEntry[] };
      if (!Array.isArray(recData?.plans) || !Array.isArray(histData?.items)) throw new Error("Unexpected case details response.");
      if (requestId !== detailsRequest.current) return;
      setPlans(recData.plans); setHistory(histData.items);
    } catch {
      if (requestId !== detailsRequest.current) return;
      setPlans([]); setHistory([]);
      setDetailsError("Recommendations and audit records could not be loaded. Retry the selected case before making a decision.");
    } finally {
      if (requestId === detailsRequest.current) setDetailsLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    void loadSelectedCaseDetails(!loading && cases.some(item => item.caseId === selectedCaseId) ? selectedCaseId : "");
  }, [selectedCaseId, cases, loading, loadSelectedCaseDetails]);

  const selectedCase = cases.find((c) => c.caseId === selectedCaseId) || null;
  const isAdminSession = session?.role === "admin" || session?.role === "administrator";
  const isRecoverySession = isAdminSession || session?.role === "operator";

  async function handleCreateDisruption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    const scenarioRevision = Number(formRevision);
    const startAt = colomboTimestamp(formStart);
    const endAt = colomboTimestamp(formEnd);
    if (!/^\d+$/.test(formRevision) || !Number.isSafeInteger(scenarioRevision) || scenarioRevision < 0) {
      setBanner({ kind: "error", text: "Enter the current scenario revision as a non-negative whole number." });
      return;
    }
    if (!startAt || !endAt || Date.parse(startAt) >= Date.parse(endAt)) {
      setBanner({ kind: "error", text: "Enter a valid Asia/Colombo start and end time. The end must be after the start." });
      return;
    }
    const body: Record<string, unknown> = {
      type: formType,
      scenarioId: formScenarioId.trim(),
      scenarioRevision,
      affectedSessionIds: [formSessionId.trim()],
      startAt,
      endAt,
      timezone: "Asia/Colombo",
      priority: formPriority,
      description: formDescription.trim()
    };

    if (formType === "lecturer_unavailable") body.lecturerId = formEntityId.trim();
    if (formType === "room_maintenance") body.roomId = formEntityId.trim();

    try {
      const res = await fetch(`${API_BASE}/operations/disruptions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders()
        },
        body: JSON.stringify(body)
      });
      const data = (await res.json()) as { disruptionId?: string; caseId?: string; message?: string };
      if (!res.ok) {
        setBanner({ kind: "error", text: data.message || "Failed to create disruption." });
        return;
      }
      if (data.caseId) setSelectedCaseId(data.caseId);
      setBanner({ kind: "info", text: `Disruption ${data.disruptionId} created with case ${data.caseId}.` });
      await loadDashboardData();
    } catch {
      setBanner({ kind: "error", text: "Unable to reach Operations service." });
    }
  }

  async function runCaseAction(path: string, method = "POST", body?: unknown) {
    setBanner(null);
    if (!session?.token) {
      setBanner({ kind: "error", text: "Sign in with a verified Bearer token before performing recovery or approval actions." });
      return;
    }

    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...authHeaders()
        },
        body: body ? JSON.stringify(body) : undefined
      });
      const data = (await res.json()) as { code?: string; message?: string; status?: string };
      if (!res.ok) {
        setBanner({ kind: "error", text: `${data.code || "ERROR"}: ${data.message || "Action failed."}` });
        return;
      }
      setBanner({ kind: "info", text: `Action succeeded (${data.status || "ok"}).` });
      await loadDashboardData();
    } catch {
      setBanner({ kind: "error", text: "Unable to reach Operations service." });
    }
  }

  return (
    <div className="ops-workspace">
      <div className="ops-toolbar">
        <div className="ops-auth-bar">
          <span className="ops-auth-status">
            Verified Session:{" "}
            <strong>{session ? `${session.userId} (${session.role})` : "Unauthenticated"}</strong>
          </span>
          <select
            aria-label="Demo role"
            value={selectedDemoRole}
            onChange={(e) => setSelectedDemoRole(e.target.value)}
            className="ops-token-input"
            style={{ minWidth: 130 }}
          >
            <option value="admin">Admin (JWT)</option>
            <option value="operator">Operator (JWT)</option>
            <option value="lecturer">Lecturer (JWT)</option>
          </select>
          <button
            type="button"
            className="ops-btn"
            onClick={() => void requestDevSession(selectedDemoRole)}
          >
            Switch Dev JWT
          </button>
          <input
            type="password"
            placeholder="Or paste Platform Bearer JWT..."
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            className="ops-token-input"
          />
          {manualToken.trim() && (
            <button type="button" className="ops-btn" onClick={applyManualJwt}>
              Use Token
            </button>
          )}
        </div>

        <div className="ops-auth-bar">
          <button type="button" className="ops-btn" onClick={() => void loadDashboardData()} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <Link to="/simulations" className="ops-link-btn">
            Simulations
          </Link>
        </div>
      </div>

      {banner && <div className={`ops-banner ops-banner-${banner.kind}`}>{banner.text}</div>}
      {dashboardError && <div className="ops-banner ops-banner-error" role="alert">
        <p>{dashboardError}</p>
        <button type="button" className="ops-btn" onClick={() => void loadDashboardData()} disabled={loading}>Retry Operations</button>
      </div>}

      <nav className="ops-tabs" aria-label="Operations sections">
        {(
          [
            ["incidents", "Incident Board"],
            ["approvals", "Approvals & Apply"],
            ["notifications", `Notifications (${notifications.length})`],
            ["history", "Audit History"],
            ["reports", "Reports"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`ops-tab ${activeTab === id ? "ops-tab-active" : ""}`}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {activeTab === "incidents" && (
        <section className="ops-grid">
          <div className="ops-card">
            <h2>Report Disruption</h2>
            <form className="ops-form" onSubmit={handleCreateDisruption}>
              <div className="ops-form-row">
                <label className="ops-field">
                  Type
                  <select value={formType} onChange={(e) => setFormType(e.target.value)}>
                    <option value="lecturer_unavailable">Lecturer Unavailable</option>
                    <option value="lecture_postponement">Lecture Postponement</option>
                    <option value="room_maintenance">Room / Lab Maintenance</option>
                    <option value="emergency_incident">Emergency Incident</option>
                  </select>
                </label>
                <label className="ops-field">
                  Priority
                  <select value={formPriority} onChange={(e) => setFormPriority(e.target.value)}>
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </label>
              </div>
              <div className="ops-form-row">
                <label className="ops-field">
                  Scenario ID
                  <input value={formScenarioId} onChange={(e) => setFormScenarioId(e.target.value)} required />
                </label>
                <label className="ops-field">
                  Scenario revision
                  <input type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" value={formRevision}
                    onChange={(e) => setFormRevision(e.target.value)} required />
                </label>
                <label className="ops-field">
                  Session ID
                  <input value={formSessionId} onChange={(e) => setFormSessionId(e.target.value)} required />
                </label>
                <label className="ops-field">
                  {formType === "room_maintenance" ? "Room ID" : "Lecturer ID"}
                  <input value={formEntityId} onChange={(e) => setFormEntityId(e.target.value)}
                    required={formType === "room_maintenance" || formType === "lecturer_unavailable"} />
                </label>
              </div>
              <div className="ops-form-row">
                <label className="ops-field">
                  Start time (Asia/Colombo)
                  <input type="datetime-local" step="1" value={formStart} onChange={(e) => setFormStart(e.target.value)} required />
                </label>
                <label className="ops-field">
                  End time (Asia/Colombo)
                  <input type="datetime-local" step="1" value={formEnd} onChange={(e) => setFormEnd(e.target.value)} required />
                </label>
              </div>
              <p className="ops-meta">Use the selected scenario's current revision. Report times are interpreted in Asia/Colombo (UTC+05:30).</p>
              <label className="ops-field">
                Description
                <textarea rows={3} minLength={5} maxLength={500} value={formDescription} onChange={(e) => setFormDescription(e.target.value)} required />
              </label>
              <button type="submit" className="ops-btn ops-btn-primary">
                Create Disruption &amp; Recovery Case
              </button>
            </form>
          </div>

          <div className="ops-card">
            <h2>Recovery Case Queue {loading ? "(Loading...)" : dashboardError ? "(Unavailable)" : `(${cases.length})`}</h2>
            <div className="ops-form-row" style={{ marginBottom: 12 }}>
              <label className="ops-field">
                Status
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All Statuses</option>
                  <option value="reported">Reported</option>
                  <option value="investigating">Investigating</option>
                  <option value="awaiting_approval">Awaiting Approval</option>
                  <option value="approved">Approved</option>
                  <option value="applied">Applied</option>
                  <option value="rejected">Rejected</option>
                  <option value="stale">Stale</option>
                </select>
              </label>
              <label className="ops-field">
                Priority
                <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                  <option value="">All Priorities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="normal">Normal</option>
                  <option value="low">Low</option>
                </select>
              </label>
            </div>

            <div className="ops-list">
              {cases.map((item) => (
                <div
                  key={item.caseId}
                  className={`ops-item ${selectedCaseId === item.caseId ? "ops-item-selected" : ""}`}
                >
                  <div className="ops-item-top">
                    <strong>{item.caseId}</strong>
                    <div className="ops-badges">
                      <span className={`ops-badge ops-badge-${item.priority}`}>{item.priority}</span>
                      <span className={`ops-badge ops-badge-${item.status}`}>{item.status}</span>
                    </div>
                  </div>
                  <p className="ops-meta">
                    Scenario: {item.scenarioId} (rev {item.scenarioRevision}) · Sync: {item.constraintSyncStatus}
                  </p>
                  <div className="ops-actions-row">
                    <button type="button" className="ops-btn" onClick={() => setSelectedCaseId(item.caseId)}>
                      Select
                    </button>
                    <button
                      type="button"
                      className="ops-btn"
                      disabled={!isRecoverySession}
                      title={!isRecoverySession ? "Requires operator or admin role" : undefined}
                      onClick={() => void runCaseAction(`/operations/cases/${item.caseId}/sync-constraints`)}
                    >
                      Sync Constraints
                    </button>
                    <button
                      type="button"
                      className="ops-btn ops-btn-primary"
                      disabled={!isRecoverySession}
                      title={!isRecoverySession ? "Requires operator or admin role" : undefined}
                      onClick={() =>
                        void runCaseAction(`/operations/cases/${item.caseId}/investigations`, "POST", {})
                      }
                    >
                      Start AI Investigation
                    </button>
                  </div>
                </div>
              ))}
              {loading && <p className="ops-meta" role="status">Loading recovery cases...</p>}
              {!loading && dashboardError && <p className="ops-meta">The recovery case queue is unavailable.</p>}
              {!loading && !dashboardError && cases.length === 0 && <p className="ops-meta">No recovery cases found.</p>}
            </div>
          </div>
        </section>
      )}

      {activeTab === "approvals" && (
        <section className="ops-card">
          <h2>Administrator Approval &amp; Simulation Apply</h2>
          {!isAdminSession && (
            <p className="ops-meta">
              Approval and simulation application require a verified <strong>admin</strong> JWT role.
            </p>
          )}
          {!selectedCase ? (
            <p className="ops-meta">Select a recovery case from the Incident Board first.</p>
          ) : (
            <>
              <p className="ops-meta">
                Selected Case: <strong>{selectedCase.caseId}</strong> · Status:{" "}
                <strong>{selectedCase.status}</strong> · Revision: <strong>{selectedCase.scenarioRevision}</strong>
                {selectedCase.applicationStatus ? ` · Application: ${selectedCase.applicationStatus}` : ""}
              </p>

              <label className="ops-field" style={{ maxWidth: 640, margin: "12px 0" }}>
                Decision Reason (required for audit log)
                <input value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} />
              </label>

              <div className="ops-list">
                {detailsLoading && <p className="ops-meta" role="status">Loading recommendations and audit records...</p>}
                {detailsError && <div className="ops-banner ops-banner-error" role="alert">
                  <p>{detailsError}</p>
                  <button type="button" className="ops-btn" onClick={() => void loadSelectedCaseDetails(selectedCaseId)}>Retry case details</button>
                </div>}
                {plans.map((plan) => (
                  <div key={plan.recoveryPlanId} className="ops-item">
                    <div className="ops-item-top">
                      <strong>{plan.recoveryPlanId}</strong>
                      <div className="ops-badges">
                        <span className="ops-badge">{plan.validationStatus}</span>
                        {plan.isMockValidation && <span className="ops-badge ops-badge-mock">Mock Validation</span>}
                      </div>
                    </div>
                    <p className="ops-meta">{plan.explanation}</p>
                    {plan.moves.map((m) => (
                      <p key={`${m.sessionId}-${m.toRoomId}`} className="ops-meta">
                        Move <strong>{m.sessionId}</strong>: {m.fromRoomId} → <strong>{m.toRoomId}</strong> ({m.startAt})
                      </p>
                    ))}
                    <div className="ops-actions-row">
                      <button
                        type="button"
                        className="ops-btn ops-btn-success"
                        disabled={
                          !isAdminSession ||
                          selectedCase.status !== "awaiting_approval" ||
                          plan.validationStatus !== "valid"
                        }
                        onClick={() =>
                          void runCaseAction(`/operations/cases/${selectedCase.caseId}/decision`, "POST", {
                            decision: "approve",
                            recoveryPlanId: plan.recoveryPlanId,
                            scenarioRevision: selectedCase.scenarioRevision,
                            planHash: plan.planHash,
                            reason: decisionReason
                          })
                        }
                      >
                        Approve Plan
                      </button>
                      <button
                        type="button"
                        className="ops-btn ops-btn-danger"
                        disabled={!isAdminSession || selectedCase.status !== "awaiting_approval"}
                        onClick={() =>
                          void runCaseAction(`/operations/cases/${selectedCase.caseId}/decision`, "POST", {
                            decision: "reject",
                            recoveryPlanId: plan.recoveryPlanId,
                            scenarioRevision: selectedCase.scenarioRevision,
                            reason: decisionReason
                          })
                        }
                      >
                        Reject Plan
                      </button>
                    </div>
                  </div>
                ))}
                {!detailsLoading && !detailsError && plans.length === 0 && (
                  <p className="ops-meta">No recommendations yet. Start an AI investigation on the Incident Board.</p>
                )}
              </div>

              {(selectedCase.status === "approved" || selectedCase.status === "application_failed") && (
                <div className="ops-actions-row" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="ops-btn ops-btn-primary"
                    disabled={!isAdminSession}
                    onClick={() => void runCaseAction(`/operations/cases/${selectedCase.caseId}/apply`, "POST", {})}
                  >
                    Apply Approved Plan to Simulation (Spring Boot)
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {activeTab === "notifications" && (
        <section className="ops-card">
          <h2>In-App Simulation Notifications</h2>
          <div className="ops-list">
            {notifications.map((n) => (
              <div key={n.notificationId} className="ops-item">
                <div className="ops-item-top">
                  <strong>{n.title}</strong>
                  <div className="ops-badges">
                    <span className={`ops-badge ops-badge-${n.deliveryStatus}`}>{n.deliveryStatus}</span>
                    <span className="ops-badge">{n.read ? "Read" : "Unread"}</span>
                  </div>
                </div>
                <p className="ops-meta">Recipient: {n.recipientId} · Attempts: {n.attempts}</p>
                <p className="ops-meta">{n.message}</p>
                <div className="ops-actions-row">
                  {!n.read && (
                    <button
                      type="button"
                      className="ops-btn"
                      onClick={() => void runCaseAction(`/operations/notifications/${n.notificationId}`, "PATCH", {})}
                    >
                      Mark Read
                    </button>
                  )}
                  {n.deliveryStatus === "failed" && isAdminSession && (
                    <button
                      type="button"
                      className="ops-btn ops-btn-primary"
                      onClick={() =>
                        void runCaseAction(`/operations/notifications/${n.notificationId}/retry`, "POST", {})
                      }
                    >
                      Retry Delivery
                    </button>
                  )}
                </div>
              </div>
            ))}
            {notifications.length === 0 && <p className="ops-meta">{loading ? "Loading Operations records..." : dashboardError
              ? "Notifications could not be loaded." : !session ? "Sign in to load your notifications." : "No notifications for the active session."}</p>}
          </div>
        </section>
      )}

      {activeTab === "history" && (
        <section className="ops-card">
          <h2>Audit Timeline {selectedCase ? `— ${selectedCase.caseId}` : ""}</h2>
          <div className="ops-timeline">
            {history.map((entry) => (
              <div key={entry.auditId} className="ops-timeline-entry">
                <strong>{entry.eventType}</strong>
                <p className="ops-meta">
                  Actor: {entry.actorId} · {entry.oldStatus || "none"} → {entry.newStatus || "same"} · Trace:{" "}
                  {entry.traceId || "n/a"}
                </p>
                <p className="ops-meta">{entry.createdAt}</p>
              </div>
            ))}
            {history.length === 0 && <p className="ops-meta">{detailsLoading ? "Loading audit records..." : dashboardError || detailsError
              ? "Audit records could not be loaded." : "No audit entries loaded for the selected case."}</p>}
          </div>
        </section>
      )}

      {activeTab === "reports" && (
        <section>
          {loading ? <p className="ops-meta" role="status">Loading Operations report...</p> : !report
            ? <p className="ops-meta">Operations report unavailable. Refresh when the service is ready.</p> : <>
          <div className="ops-kpi-grid">
            <div className="ops-card">
              <div className="ops-kpi-label">Total Cases</div>
              <div className="ops-kpi-value">{report?.summary.totalCases ?? 0}</div>
            </div>
            <div className="ops-card">
              <div className="ops-kpi-label">Open Backlog</div>
              <div className="ops-kpi-value">{report?.summary.openBacklogCount ?? 0}</div>
            </div>
            <div className="ops-card">
              <div className="ops-kpi-label">Applied Recovery Rate</div>
              <div className="ops-kpi-value">{formatRate(report?.summary.appliedRecoveryRate ?? null)}</div>
            </div>
            <div className="ops-card">
              <div className="ops-kpi-label">Notification Delivery</div>
              <div className="ops-kpi-value">{formatRate(report?.notifications.deliveryRate ?? null)}</div>
            </div>
          </div>

          <div className="ops-grid">
            <div className="ops-card">
              <h3>Disruptions by Type</h3>
              {Object.entries(report?.disruptionsByType || {}).map(([key, count]) => (
                <p key={key} className="ops-meta">
                  {key}: <strong>{count}</strong>
                </p>
              ))}
              {Object.keys(report?.disruptionsByType || {}).length === 0 && (
                <p className="ops-meta">No disruptions recorded yet.</p>
              )}
            </div>
            <div className="ops-card">
              <h3>Disruptions by Priority</h3>
              {Object.entries(report?.disruptionsByPriority || {}).map(([key, count]) => (
                <p key={key} className="ops-meta">
                  {key}: <strong>{count}</strong>
                </p>
              ))}
              {Object.keys(report?.disruptionsByPriority || {}).length === 0 && (
                <p className="ops-meta">No priority metrics recorded yet.</p>
              )}
            </div>
          </div>
          </>}
        </section>
      )}
    </div>
  );
}
