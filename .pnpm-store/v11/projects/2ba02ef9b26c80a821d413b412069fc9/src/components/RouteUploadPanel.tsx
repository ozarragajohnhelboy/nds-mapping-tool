import { useRef } from "react";
import { IconPath, IconUpload } from "./icons";

interface Props {
  beginningName: string;
  endingName: string;
  busy: boolean;
  statusMessage: string;
  statusIsError: boolean;
  onBeginningFile: (file: File) => void;
  onEndingFile: (file: File) => void;
}

interface FileButtonProps {
  label: string;
  fileName: string;
  busy: boolean;
  onFile: (file: File) => void;
}

const ACCEPT = ".csv,.xlsx";

function RouteFileButton({ label, fileName, busy, onFile }: FileButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const loaded = Boolean(fileName);

  return (
    <button
      type="button"
      className={`route-file-button ${loaded ? "loaded" : ""}`}
      disabled={busy}
      onClick={() => inputRef.current?.click()}
    >
      <span className="route-file-icon">
        <IconUpload size={16} />
      </span>
      <span className="route-file-copy">
        <strong>{label}</strong>
        <small title={fileName || "CSV or XLSX"}>{fileName || "CSV or XLSX"}</small>
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        style={{ display: "none" }}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = "";
        }}
      />
    </button>
  );
}

export function RouteUploadPanel({
  beginningName,
  endingName,
  busy,
  statusMessage,
  statusIsError,
  onBeginningFile,
  onEndingFile,
}: Props) {
  return (
    <section className="side-panel">
      <h3 className="side-panel-title">
        <IconPath size={13} /> Route files
      </h3>
      <div className={`route-upload-grid ${busy ? "busy" : ""}`}>
        <RouteFileButton
          label="Beginning"
          fileName={beginningName}
          busy={busy}
          onFile={onBeginningFile}
        />
        <RouteFileButton label="Ending" fileName={endingName} busy={busy} onFile={onEndingFile} />
      </div>
      <p className={`hint ${statusIsError ? "hint-warn" : ""}`} aria-live="polite">
        {statusMessage}
      </p>
    </section>
  );
}
