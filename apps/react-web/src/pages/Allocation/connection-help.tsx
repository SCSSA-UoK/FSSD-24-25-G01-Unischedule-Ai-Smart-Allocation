import type { AllocationApiError } from "./_lib/client";
import styles from "./connection-help.module.css";

type Context = "scenarios" | "reference" | "search" | "validation";

function guidance(code: string | undefined, context: Context, live: boolean) {
  if (live && ["NOT_FOUND", "ALLOCATION_UNAVAILABLE"].includes(code ?? "")) return {
    explanation: "The configured live Allocation connection is unavailable.",
    action: "Check the running Allocation service and frontend gateway, then restart the current project with its live service configuration. A failed live connection does not switch to demonstration data.",
    command: "npm.cmd run dev:allocation -- --live",
  };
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
    action: "Check the configured source services and retry. A failed live request does not switch to demonstration data.",
  };
  if (code === "DEPENDENCY_API_MISSING") return {
    explanation: "A configured input service has not provided the required versioned Allocation API.",
    action: "Ask the Platform or Facilities owner to provide the agreed endpoint, then refresh the scenarios. Existing weekly timetable and room directory APIs do not replace this contract.",
  };
  if (code === "DEPENDENCY_AUTH_FAILED") return {
    explanation: "A live input service rejected the server's service credentials.",
    action: "Ask the team maintainer to check the Platform and Facilities service authorization settings, then refresh the scenarios.",
  };
  if (["DEPENDENCY_INVALID_RESPONSE", "DEPENDENCY_DATA_INCOMPLETE", "DATA_INCOMPLETE"].includes(code ?? "")) return {
    explanation: code === "DEPENDENCY_INVALID_RESPONSE" ? "An input service returned data that does not meet the versioned contract." : "Required dated session or room facts are missing.",
    action: "The source owner must supply the missing or invalid fields before searching can continue. Dates, enrollment, requirements and physical room facts are not filled with guessed defaults.",
  };
  if (["PLATFORM_VALIDATION_UNAVAILABLE", "PLATFORM_UNAVAILABLE"].includes(code ?? "")) return {
    explanation: "The authoritative Platform assessment is unavailable.",
    action: "Check that the configured Platform implements the whole-plan validation endpoint. The proposal stays pending until matching fresh evidence is returned; it is not approved or applied.",
  };
  if (code === "PLATFORM_AUTH_FAILED") return {
    explanation: "Platform rejected the validation service credentials.",
    action: "Ask the Platform owner to check the server-to-server validation authorization settings, then request assessment again.",
  };
  if (code === "PLATFORM_VALIDATION_TIMEOUT") return {
    explanation: "Platform did not finish assessment within the time limit.",
    action: "Check the Platform service and retry. A timeout supplies no validation evidence.",
  };
  if (["PLATFORM_INVALID_RESPONSE", "PLATFORM_ORIGIN_MISMATCH", "LIVE_INPUTS_REQUIRED"].includes(code ?? "")) return {
    explanation: "The assessment could not be bound to the required live inputs and Platform evidence.",
    action: "Check that actual versioned input adapters and validation use the same Platform origin and agreed contract. Fixture or incomplete input data cannot establish live validity.",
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
  const help = guidance(error.code, context, error.sourceMode === "live");
  if (!help) return null;
  return <div className={styles.help}>
    <p>{help.explanation}</p>
    {error.dependencyDetails && ["DEPENDENCY_API_MISSING", "DEPENDENCY_AUTH_FAILED", "DEPENDENCY_INVALID_RESPONSE", "DEPENDENCY_DATA_INCOMPLETE", "DATA_INCOMPLETE"].includes(error.code ?? "") && <div>
      <p>Input provider: {error.dependencyDetails.provider === "platform" ? "Platform" : "Facilities"}.</p>
      {!!error.dependencyDetails.fields?.length && <><p>Fields requiring attention:</p><ul>{error.dependencyDetails.fields.map((field) => <li key={field}><code>{field}</code></li>)}</ul></>}
    </div>}
    <details>
      <summary>Connection help</summary>
      <p>Demonstration scenarios use Allocation (default port 4001). Imported historical records also require Platform (default port 8081).</p>
      <p>{help.action}</p>
      {help.command && <pre><code>{help.command}</code></pre>}
      {["NOT_FOUND", "ALLOCATION_UNAVAILABLE", "ALLOCATION_TIMEOUT", "DEPENDENCY_TIMEOUT", "PLATFORM_REFERENCE_TIMEOUT"].includes(error.code ?? "") && <p>For a connection report, run <code>npm.cmd run check:allocation</code> in another terminal.</p>}
    </details>
  </div>;
}
