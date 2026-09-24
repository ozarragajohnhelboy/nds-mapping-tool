import { useRef, useState } from "react";
import type { DragEvent } from "react";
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
 *
 * Picked through the button or dropped onto it, the way the pins upload takes
 * its file (see UploadPanel): the two workflows sit behind the same tabs, and a
 * drop that works on one should not be refused by the other. A file dropped
 * while an import is running is ignored, as the button is.
 */
export function RouteUploadPanel({
  fileName,
  busy,
  statusMessage,
  statusIsError,
  onFile,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const loaded = Boolean(fileName);

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <section className="side-panel">
      <h3 className="side-panel-title">
        <IconPath size={13} /> Route list
      </h3>
      <div
        className={`route-upload-grid ${busy ? "busy" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <button
          type="button"
          className={`route-file-button ${loaded ? "loaded" : ""} ${dragging ? "dragover" : ""}`}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <span className="route-file-icon">
            <IconUpload size={16} />
          </span>
          <span className="route-file-copy">
            <strong>Upload route list</strong>
            <small title={fileName || "Drop CSV / XLSX or click"}>
              {fileName || "Drop CSV / XLSX or click"}
            </small>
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
