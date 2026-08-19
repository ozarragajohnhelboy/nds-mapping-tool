import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { IconUpload } from "./icons";

interface Props {
  loaded: boolean;
  busy: boolean;
  statusMessage: string;
  statusIsError: boolean;
  onFile: (file: File) => void;
}

export function UploadPanel({ loaded, busy, statusMessage, statusIsError, onFile }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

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
        <IconUpload size={13} /> Upload file
      </h3>
      <div
        className={`upload-zone ${dragging ? "dragover" : ""} ${loaded ? "loaded" : ""} ${busy ? "busy" : ""}`}
        role="button"
        tabIndex={0}
        aria-label="Upload a KMZ, KML, CSV or XLSX file"
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && !busy) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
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
        {loaded && <span className="loaded-label">LOADED</span>}
        <div className="upload-icon">
          <IconUpload size={26} />
        </div>
        <h4>Drop KMZ / KML / CSV / XLSX here</h4>
        <p>or click to browse</p>
        <input
          ref={inputRef}
          type="file"
          accept=".kmz,.kml,.csv,.xlsx"
          style={{ display: "none" }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = ""; // allow re-selecting the same file later
          }}
        />
      </div>
      <p className={`hint ${statusIsError ? "hint-warn" : ""}`} aria-live="polite">
        {statusMessage}
      </p>
    </section>
  );
}
