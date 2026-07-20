import { useState } from "react";

/**
 * One-time, optional visitor-name prompt (replaces the macro's Firebase
 * banner). The name is stored locally and attached to anonymous usage pings
 * so the team can tell usage apart.
 */
export const NAME_KEY = "mappingTool_visitorName";

export function NameBanner({ onDone }: { onDone: (name: string) => void }) {
  const [value, setValue] = useState("");

  const save = (name: string) => {
    localStorage.setItem(NAME_KEY, name);
    onDone(name);
  };

  return (
    <div className="name-banner">
      <span className="name-banner-text">
        👋 First time here — what's your name? (helps us tell usage apart; optional)
      </span>
      <input
        type="text"
        value={value}
        maxLength={40}
        placeholder="Your name"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") save(value.trim() || "Anonymous");
        }}
      />
      <button className="btn btn-primary btn-sm" onClick={() => save(value.trim() || "Anonymous")}>
        Save
      </button>
      <button className="btn-link" onClick={() => save("Anonymous")}>
        Skip
      </button>
    </div>
  );
}
