"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { translate } from "@/i18n/runtime";
import { formatTestError } from "@/shared/utils/testErrorFormat";

// Inline result of a failed model test, shown directly under the model row.
// `detail` is the per-model result the pages keep:
// { status, message, httpStatus, stage, latencyMs }. The text is redacted and
// capped again here, so a result that came from anywhere is safe to render.
export default function TestErrorDetail({ detail, className = "" }) {
  const [expanded, setExpanded] = useState(false);
  if (!detail || detail.status !== "error") return null;

  const info = formatTestError({
    status: detail.httpStatus,
    error: detail.message,
    latencyMs: detail.latencyMs,
    stage: detail.stage,
    keep: detail.keep,
  });
  const text = expanded ? info.full : info.message;
  const head = info.httpStatus ? `HTTP ${info.httpStatus}${text ? ": " : ""}` : "";

  return (
    <div
      role="alert"
      className={`mt-2 w-full min-w-0 max-w-full rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs leading-snug text-red-600 dark:text-red-400 ${className}`}
    >
      <p className="min-w-0 break-words font-semibold [overflow-wrap:anywhere]">
        {translate(info.label)}
        {info.latencyMs !== null && <span className="font-normal opacity-80">{` (${info.latencyMs} ms)`}</span>}
      </p>
      {(head || text) && (
        <p className="mt-0.5 min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
          {head}
          {text}
        </p>
      )}
      {info.truncated && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="mt-1 inline-flex min-h-8 items-center text-[11px] font-semibold underline underline-offset-2 hover:opacity-80"
        >
          {expanded ? translate("Show less") : translate("Show full")}
        </button>
      )}
    </div>
  );
}

TestErrorDetail.propTypes = {
  detail: PropTypes.shape({
    status: PropTypes.string,
    message: PropTypes.string,
    httpStatus: PropTypes.number,
    stage: PropTypes.string,
    latencyMs: PropTypes.number,
    keep: PropTypes.arrayOf(PropTypes.string),
  }),
  className: PropTypes.string,
};
