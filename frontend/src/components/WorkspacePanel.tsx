import type { ReactNode } from "react";
import { IconChevronDown, IconChevronRight, IconSpinner } from "./icons";

interface Props {
  id: string;
  title: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  className?: string;
  hiddenCount?: number;
  hiddenNote?: string;
  busy?: boolean;
  /**
   * Controls of the section's own, drawn in its header just ahead of the
   * chevron — the Places panel's "New folder". Kept out of the toggle (a
   * button cannot hold a button) and out of the heading (a heading that read
   * "Places New folder" would be the wrong name for it): they float over a
   * slot the toggle leaves empty for them, so they sit where they look like
   * they belong while the markup stays honest.
   */
  actions?: ReactNode;
}

/** Independent dock sections keep their controls and scroll position mounted. */
export function WorkspacePanel({
  id,
  title,
  icon,
  open,
  onToggle,
  children,
  className = "",
  hiddenCount = 0,
  hiddenNote,
  busy = false,
  actions,
}: Props) {
  return (
    <section className={`workspace-panel ${open ? "is-open" : ""} ${className}`} aria-label={title}>
      <div className="workspace-panel-head">
        <h2 className="workspace-panel-heading">
          <button
            type="button"
            id={`${id}-toggle`}
            className="workspace-panel-toggle"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={onToggle}
          >
            <span className="workspace-panel-icon" aria-hidden="true">{icon}</span>
            <span className="workspace-panel-title">{title}</span>
            {busy && (
              <span role="status" aria-label="Reading file"><IconSpinner size={13} /></span>
            )}
            {hiddenCount > 0 && (
              <span className="panel-hidden-badge" title={hiddenNote}>{hiddenCount} hidden</span>
            )}
            {actions && <span className="workspace-panel-action-slot" aria-hidden="true" />}
            {open ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          </button>
        </h2>
        {actions && <div className="workspace-panel-actions">{actions}</div>}
      </div>
      <div id={`${id}-body`} className="workspace-panel-body" hidden={!open} aria-labelledby={`${id}-toggle`}>
        {children}
      </div>
    </section>
  );
}
