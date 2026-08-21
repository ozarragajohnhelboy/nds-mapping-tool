import { useRef } from "react";
import { IconPath, IconUpload } from "./icons";

interface Props {
  fileName: string;
  busy: boolean;
  statusMessage: string;
  statusIsError: boolean;
  onFile: (file: File) => void;
}

const ACCEPT = ".csv,.xlsx";

/**
 * The routes workflow's one upload.
 *
 * One file, because one row of a route list already holds a whole route: the
 * road, both cross streets, and the id, city and state they share. The two
 * buttons this replaced asked for the two ends as separate lists paired by row
 * number, which put the burden of keeping them in step on whoever built them.
 */
export function RouteUploadPanel({
  fileName,
  busy,
  statusMessage,
  statusIsError,
  onFile,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const loaded = Boolean(fileName);

  return (
    <section className="side-panel">
      <h3 className="side-panel-title">
        <IconPath size={13} /> Route list
      </h3>
      <div className={`route-upload-grid ${busy ? "busy" : ""}`}>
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
            <strong>Upload route list</strong>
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
      </div>
      <p className={`hint ${statusIsError ? "hint-warn" : ""}`} aria-live="polite">
        {statusMessage}
      </p>
    </section>
  );
}
