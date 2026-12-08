import type { Session } from "../types/timetable";
const studyYear = (year?: number | null) => year == null ? "Study year unknown" : `Year ${year}`;
const prettyDay = (day?: string | null) => day ? day.charAt(0) + day.slice(1).toLowerCase() : "Day unknown";
const formatTime = (value?: string | null) => value ? value.slice(0, 5) : "--:--";
export default function SessionCard({ session }: { session: Session }) {
  return (
    <article className="session-card">
      <div className="session-top">
        <span className="day-tag">
          {prettyDay(session.dayOfWeek)}
        </span>

        <span className="year-tag">
          {studyYear(session.yearOfStudy)}
        </span>

        <span className="session-time">
          {formatTime(session.startTime)} –{" "}
          {formatTime(session.endTime)}
        </span>
      </div>

      <div className="session-title">
        {session.moduleTitle || "Module title unavailable"}
      </div>

      <div className="session-codes">
        {session.moduleCodes?.join(" / ") ||
          "Code not recorded"}

        {session.sessionType
          ? ` · ${session.sessionType}`
          : ""}
      </div>

      <div className="session-footer">
        <span>
          📍 {session.roomCode || "Room not recorded"}
        </span>

        {session.group && <span>{session.group}</span>}
      </div>
    </article>
  );
}

