import type { AllocationApiError } from "./_lib/client";
import styles from "./connection-help.module.css";

type Context = "scenarios" | "reference" | "search";

function guidance(code: string | undefined, context: Context) {
  if (code === "NOT_FOUND") return {
    explanation: "This page and the running gateway or Allocation service may be different versions.",
    action: "Stop old UniSchedule terminals with Ctrl+C and update the repository. From the repository root, restart Allocation and the frontend/gateway together with the demonstration command below. Frontend hot reload does not refresh an older Node gateway.",
    command: "npm.cmd run dev:allocation -- --demo",
  };
  if (code === "ALLOCATION_UNAVAILABLE") return {
    explanation: "The frontend could not reach the Allocation service.",
    action: "Start Allocation and the frontend/gateway together from the repository root with the demonstration command below. Wait for both services to start, then retry. If an old UniSchedule process is running, stop it with Ctrl+C first.",
    command: "npm.cmd run dev:allocation -- --demo",
  };
  if (code === "PLATFORM_REFERENCE_UNAVAILABLE") return {
    explanation: "Allocation is reachable, but the Platform reference source is unavailable.",
    action: "Imported historical records need Platform (default port 8081) and its configured database. From the repository root, start Platform in a separate terminal and wait for startup to finish before retrying.",
    command: "cd services/platform-service\nmvn.cmd spring-boot:run",
  };
  if (["ALLOCATION_TIMEOUT", "DEPENDENCY_TIMEOUT", "PLATFORM_REFERENCE_TIMEOUT"].includes(code ?? "")) return {
    explanation: "A required service did not respond within the time limit.",
    action: context === "reference"
      ? "Retry the imported records. If the timeout repeats, check Allocation (default port 4001), Platform (default port 8081) and Platform's database connection."
      : "Retry the scenario request. If the timeout repeats, check Allocation (default port 4001) and any configured live scenario or room services.",
  };
  if (code === "DEPENDENCY_UNAVAILABLE") return {
    explanation: "Allocation responded, but its configured scenario or room source is unavailable.",
    action: "Check the configured source services and retry. Demonstration scenarios are available when Allocation is configured to use its fixture inputs.",
  };
  if (code === "PLATFORM_REFERENCE_AUTH_FAILED") return {
    explanation: "Platform rejected the reference connection's service credentials.",
    action: "Ask the team maintainer to check the server-to-server authorization settings, then retry the imported records.",
  };
  if (code === "PLATFORM_REFERENCE_INVALID_RESPONSE") return {
    explanation: "Platform returned reference data that this version could not read.",
    action: "Check that the frontend, Allocation service and Platform reference API use compatible versions, then retry.",
  };
  if (code === "ALLOCATION_CONFIGURATION") return {
    explanation: "The frontend gateway's Allocation connection is not configured correctly.",
    action: "Check the gateway's server-side Allocation address and timeout, then restart the frontend gateway and retry.",
  };
  if (code === "INVALID_ALLOCATION_RESPONSE") return {
    explanation: "The configured backend address did not return the expected Allocation API data.",
    action: "Check that ALLOCATION_API_URL in the frontend settings points to Allocation, normally http://127.0.0.1:4001, rather than a website port. Update and restart the matching backend and frontend/gateway, then retry.",
  };
  return null;
}

export default function ConnectionHelp({ error, context }: { error: AllocationApiError; context: Context }) {
  const help = guidance(error.code, context);
  if (!help) return null;
  return <div className={styles.help}>
    <p>{help.explanation}</p>
    <details>
      <summary>Connection help</summary>
      <p>Demonstration scenarios use Allocation (default port 4001). Imported historical records also require Platform (default port 8081).</p>
      <p>{help.action}</p>
      {help.command && <pre><code>{help.command}</code></pre>}
      {["NOT_FOUND", "ALLOCATION_UNAVAILABLE", "ALLOCATION_TIMEOUT", "DEPENDENCY_TIMEOUT", "PLATFORM_REFERENCE_TIMEOUT"].includes(error.code ?? "") && <p>For a connection report, run <code>npm.cmd run check:allocation</code> in another terminal.</p>}
    </details>
  </div>;
}
