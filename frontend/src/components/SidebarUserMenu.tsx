import { useEffect, useRef, useState } from "react";
import { IconUser } from "./icons";

/**
 * The signed-in name in the sidebar footer. The footer sits on the bottom
 * edge, so the account menu opens upward — a menu below the name would leave
 * the screen.
 */
export function SidebarUserMenu({
  name,
  detail,
  title,
  onLogout,
}: {
  name: string;
  detail: string;
  title: string;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="sidebar-account" ref={rootRef}>
      <button
        type="button"
        className="sidebar-user"
        title={title}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="sidebar-user-avatar" aria-hidden="true">
          <IconUser size={13} />
        </span>
        <span className="sidebar-user-text">
          <span className="sidebar-user-name">{name}</span>
          <span className="sidebar-user-sub">{detail}</span>
        </span>
      </button>
      {open && (
        <div className="sidebar-account-menu" role="menu" data-placement="above">
          <button
            type="button"
            className="sidebar-account-logout"
            role="menuitem"
            onClick={onLogout}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
