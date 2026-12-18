import { Link } from "react-router-dom";
import { ArrowRight, BrainCircuit, ClipboardList, GitBranch, ShieldCheck } from "lucide-react";
import "./IntegrationPage.css";

type Kind = "operations" | "agent";
const content = {
  operations: {
    eyebrow: "RECOVERY MANAGEMENT", title: "Operations",
    description: "Manage academic disruptions, recovery cases, approvals and notifications.",
    detail: "The Operations service is not yet connected to the develop branch. Approval and notification actions will become available after the backend and authentication contracts are integrated.",
    stages: ["Report disruption", "Assign recovery case", "Review validated plans", "Approve simulation update"],
  },
  agent: {
    eyebrow: "INTELLIGENT RECOVERY", title: "Agentic AI",
    description: "Investigate timetable disruptions and explain scheduling alternatives.",
    detail: "The Agent service is not yet implemented in the develop branch. This workspace will show actual agent investigations and tool traces once the service is available.",
    stages: ["Identify affected sessions", "Read room constraints", "Request allocation candidates", "Explain validated options"],
  },
};

export default function IntegrationPage({ kind }: { kind: Kind }) {
  const section = content[kind];
  const Icon = kind === "operations" ? ClipboardList : BrainCircuit;
  return <main className="us-integration">
    <div className="us-page-heading"><div><p className="us-eyebrow">{section.eyebrow}</p><h1>{section.title}</h1><p>{section.description}</p></div></div>
    <div className="us-integration-grid">
      <div className="us-integration-panel">
        <span className="us-integration-icon"><Icon size={24}/></span>
        <h2>Workspace integration</h2>
        <p>{section.detail}</p>
        <div className="us-integration-links"><Link to="/simulations"><GitBranch size={15}/> Open simulations <ArrowRight size={15}/></Link><Link to="/allocation"><ShieldCheck size={15}/> Open room allocation <ArrowRight size={15}/></Link></div>
      </div>
      <div className="us-integration-panel">
        <h2>Planned workflow</h2>
        <ol className="us-integration-stages">{section.stages.map((stage,i)=><li key={stage}><span>{String(i+1).padStart(2,"0")}</span>{stage}</li>)}</ol>
      </div>
    </div>
  </main>;
}
