"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import "./operations.css";

const API_BASE = process.env.NEXT_PUBLIC_OPERATIONS_API_URL || "http://localhost:4003";

type TabId = "incidents" | "approvals" | "notifications" | "history" | "reports";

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

const DEMO_CASES: RecoveryCase[] = [
  {
    caseId: "case-demo-01",
    disruptionId: "disruption-demo-01",
    scenarioId: "scenario-demo-01",
    scenarioRevision: 3,
    priority: "high",
    status: "awaiting_approval",
    constraintSyncStatus: "synced",
    applicationId: null,
    version: 3,
    createdAt: "2026-11-02T08:15:00+05:30"
  }
];

function formatRate(rate: number | null) {
  return rate === null ? "N/A" : `${Math.round(rate * 100)}%`;
}

export default function OperationsDashboardPage() {
  const [activeTab, setActiveTab] = useState<TabId>("incidents");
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
  const [loading, setLoading] = useState(false);

  const [formType, setFormType] = useState("lecturer_unavailable");
  const [formPriority, setFormPriority] = useState("high");
  const [formScenarioId, setFormScenarioId] = useState("scenario-demo-01");
  const [formSessionId, setFormSessionId] = useState("S001");
  const [formEntityId, setFormEntityId] = useState("L001");
  const [formDescription, setFormDescription] = useState("Lecturer unavailable for scheduled Monday session.");

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (priorityFilter) params.set("priority", priorityFilter);

      const [casesRes, notifRes, reportRes] = await Promise.all([
        fetch(`${API_BASE}/operations/recovery-cases?${params.toString()}`),
        fetch(`${API_BASE}/operations/notifications`, {
          headers: { "x-user-role": "admin", "x-user-id": "admin-01" }
        }),
        fetch(`${API_BASE}/operations/reports`)
      ]);

      if (!casesRes.ok) throw new Error("Operations service returned an error.");

      const casesData = await casesRes.json();
      const notifData = notifRes.ok ? await notifRes.json() : { items: [] };
      const reportData = reportRes.ok ? await reportRes.json() : null;

      setCases(casesData.items || []);
      setNotifications(notifData.items || []);
      setReport(reportData);
      setBanner(null);

      if (!selectedCaseId && casesData.items?.length > 0) {
        setSelectedCaseId(casesData.items[0].caseId);
      }
    } catch {
      setCases(DEMO_CASES);
      setSelectedCaseId((prev) => prev || DEMO_CASES[0].caseId);
      setBanner({
        kind: "warn",
        text: `Operations API (${API_BASE}) is offline. Showing demo preview data; start operations-service on port 4003 for live actions.`
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, priorityFilter, selectedCaseId]);

  const loadSelectedCaseDetails = useCallback(async (caseId: string) => {
    if (!caseId || caseId.startsWith("case-demo-")) return;
    try {
      const [recRes, histRes] = await Promise.all([
        fetch(`${API_BASE}/operations/cases/${caseId}/recommendations`),
        fetch(`${API_BASE}/operations/cases/${caseId}/history`)
      ]);
      if (recRes.ok) {
        const recData = await recRes.json();
        setPlans(recData.plans || []);
      }
      if (histRes.ok) {
        const histData = await histRes.json();
        setHistory(histData.items || []);
      }
    } catch {
      // Keep existing state when backend is unreachable.
    }
  }, []);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    if (selectedCaseId) {
      loadSelectedCaseDetails(selectedCaseId);
    }
  }, [selectedCaseId, loadSelectedCaseDetails]);

  const selectedCase = cases.find((c) => c.caseId === selectedCaseId) || null;

  async function handleCreateDisruption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    const body: Record<string, unknown> = {
      type: formType,
      scenarioId: formScenarioId,
      scenarioRevision: 2,
      affectedSessionIds: [formSessionId],
      startAt: "2026-11-02T09:00:00+05:30",
      endAt: "2026-11-02T11:00:00+05:30",
      timezone: "Asia/Colombo",
      priority: formPriority,
      description: formDescription
    };

    if (formType === "lecturer_unavailable") body.lecturerId = formEntityId;
    if (formType === "room_maintenance") body.roomId = formEntityId;

    try {
      const res = await fetch(`${API_BASE}/operations/disruptions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": formEntityId || "demo-reporter"
        },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.message || "Failed to create disruption." });
        return;
      }
      setSelectedCaseId(data.caseId);
      setBanner({ kind: "info", text: `Disruption ${data.disruptionId} created with case ${data.caseId}.` });
      await loadDashboardData();
    } catch {
      setBanner({ kind: "error", text: "Unable to reach Operations service." });
    }
  }

  async function runCaseAction(path: string, method = "POST", body?: unknown, admin = false) {
    setBanner(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-user-id": admin ? "admin-01" : "operator-01"
      };
      if (admin) headers["x-user-role"] = "admin";

      const res = await fetch(`${API_BASE}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: `${data.code || "ERROR"}: ${data.message}` });
        return;
      }
      setBanner({ kind: "info", text: `Action succeeded (${data.status || "ok"}).` });
      await loadDashboardData();
      if (selectedCaseId) await loadSelectedCaseDetails(selectedCaseId);
    } catch {
      setBanner({ kind: "error", text: "Unable to reach Operations service." });
    }
  }

  return (
    <main className="ops-page">
      <header className="ops-header">
        <div>
          <h1 className="ops-title">Academic Operations &amp; Recovery</h1>
          <p className="ops-subtitle">
            Disruption reporting, AI recovery investigations, administrator approval workflow, and simulation audit trail.
          </p>
        </div>
        <div className="ops-header-actions">
          <button type="button" className="ops-btn" onClick={loadDashboardData} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <Link href="/" className="ops-link-btn">
            Back to Home
          </Link>
        </div>
      </header>

      {banner && <div className={`ops-banner ops-banner-${banner.kind}`}>{banner.text}</div>}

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
                  Session ID
                  <input value={formSessionId} onChange={(e) => setFormSessionId(e.target.value)} required />
                </label>
                <label className="ops-field">
                  {formType === "room_maintenance" ? "Room ID" : "Lecturer ID"}
                  <input value={formEntityId} onChange={(e) => setFormEntityId(e.target.value)} />
                </label>
              </div>
              <label className="ops-field">
                Description
                <textarea rows={3} value={formDescription} onChange={(e) => setFormDescription(e.target.value)} required />
              </label>
              <button type="submit" className="ops-btn ops-btn-primary">
                Create Disruption &amp; Recovery Case
              </button>
            </form>
          </div>

          <div className="ops-card">
            <h2>Recovery Case Queue ({cases.length})</h2>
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
                      onClick={() => runCaseAction(`/operations/cases/${item.caseId}/sync-constraints`)}
                    >
                      Sync Constraints
                    </button>
                    <button
                      type="button"
                      className="ops-btn ops-btn-primary"
                      onClick={() =>
                        runCaseAction(`/operations/cases/${item.caseId}/investigations`, "POST", {})
                      }
                    >
                      Start AI Investigation
                    </button>
                  </div>
                </div>
              ))}
              {cases.length === 0 && <p className="ops-meta">No recovery cases found.</p>}
            </div>
          </div>
        </section>
      )}

      {activeTab === "approvals" && (
        <section className="ops-card">
          <h2>Administrator Approval &amp; Simulation Apply</h2>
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
                        disabled={selectedCase.status !== "awaiting_approval" || plan.validationStatus !== "valid"}
                        onClick={() =>
                          runCaseAction(
                            `/operations/cases/${selectedCase.caseId}/decision`,
                            "POST",
                            {
                              decision: "approve",
                              recoveryPlanId: plan.recoveryPlanId,
                              scenarioRevision: selectedCase.scenarioRevision,
                              planHash: plan.planHash,
                              reason: decisionReason
                            },
                            true
                          )
                        }
                      >
                        Approve Plan
                      </button>
                      <button
                        type="button"
                        className="ops-btn ops-btn-danger"
                        disabled={selectedCase.status !== "awaiting_approval"}
                        onClick={() =>
                          runCaseAction(
                            `/operations/cases/${selectedCase.caseId}/decision`,
                            "POST",
                            {
                              decision: "reject",
                              recoveryPlanId: plan.recoveryPlanId,
                              scenarioRevision: selectedCase.scenarioRevision,
                              reason: decisionReason
                            },
                            true
                          )
                        }
                      >
                        Reject Plan
                      </button>
                    </div>
                  </div>
                ))}
                {plans.length === 0 && (
                  <p className="ops-meta">No recommendations yet. Start an AI investigation on the Incident Board.</p>
                )}
              </div>

              {(selectedCase.status === "approved" || selectedCase.status === "application_failed") && (
                <div className="ops-actions-row" style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="ops-btn ops-btn-primary"
                    onClick={() =>
                      runCaseAction(`/operations/cases/${selectedCase.caseId}/apply`, "POST", {}, true)
                    }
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
                      onClick={() => runCaseAction(`/operations/notifications/${n.notificationId}`, "PATCH", {}, true)}
                    >
                      Mark Read
                    </button>
                  )}
                  {n.deliveryStatus === "failed" && (
                    <button
                      type="button"
                      className="ops-btn ops-btn-primary"
                      onClick={() =>
                        runCaseAction(`/operations/notifications/${n.notificationId}/retry`, "POST", {}, true)
                      }
                    >
                      Retry Delivery
                    </button>
                  )}
                </div>
              </div>
            ))}
            {notifications.length === 0 && <p className="ops-meta">No notifications sent yet.</p>}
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
            {history.length === 0 && <p className="ops-meta">No audit entries loaded for the selected case.</p>}
          </div>
        </section>
      )}

      {activeTab === "reports" && (
        <section>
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
        </section>
      )}
    </main>
  );
}
