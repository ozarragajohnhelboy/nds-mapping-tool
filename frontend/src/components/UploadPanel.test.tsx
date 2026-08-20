import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UploadPanel } from "./UploadPanel";

const defaults = {
  loaded: false,
  busy: false,
  statusMessage: "No file loaded yet.",
  statusIsError: false,
  onFile: vi.fn(),
};

const renderPanel = (overrides: Partial<typeof defaults> = {}) =>
  render(<UploadPanel {...defaults} {...overrides} onFile={overrides.onFile ?? vi.fn()} />);

const dropZone = () =>
  screen.getByRole("button", { name: /Upload a KMZ, KML, CSV or XLSX file/i });
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

const kmlFile = () => new File(["<kml/>"], "study.kml", { type: "application/xml" });

describe("UploadPanel", () => {
  it("shows the status message", () => {
    renderPanel({ statusMessage: "12 pins loaded from study.kmz" });
    expect(screen.getByText("12 pins loaded from study.kmz")).toBeInTheDocument();
  });

  it("marks the status as a warning when it is an error", () => {
    const { container } = renderPanel({ statusMessage: "Unsupported file.", statusIsError: true });
    expect(container.querySelector(".hint-warn")).toHaveTextContent("Unsupported file.");
  });

  it("accepts only the supported extensions", () => {
    renderPanel();
    expect(fileInput()).toHaveAttribute("accept", ".kmz,.kml,.csv,.xlsx");
  });

  it("shows a LOADED badge once a file is in", () => {
    const { rerender } = renderPanel({ loaded: false });
    expect(screen.queryByText("LOADED")).not.toBeInTheDocument();

    rerender(<UploadPanel {...defaults} loaded />);
    expect(screen.getByText("LOADED")).toBeInTheDocument();
  });

  it("hands the chosen file to the parent", async () => {
    const onFile = vi.fn();
    renderPanel({ onFile });
    const file = kmlFile();

    await userEvent.upload(fileInput(), file);

    expect(onFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  it("clears the input so the same file can be picked again", async () => {
    const onFile = vi.fn();
    renderPanel({ onFile });

    await userEvent.upload(fileInput(), kmlFile());

    expect(fileInput().value).toBe("");
  });

  it("opens the file picker on click", async () => {
    renderPanel();
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});

    await userEvent.click(dropZone());

    expect(click).toHaveBeenCalled();
  });

  it("opens the file picker from the keyboard", () => {
    renderPanel();
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});

    fireEvent.keyDown(dropZone(), { key: "Enter" });
    fireEvent.keyDown(dropZone(), { key: " " });

    expect(click).toHaveBeenCalledTimes(2);
  });

  it("ignores other keys", () => {
    renderPanel();
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});

    fireEvent.keyDown(dropZone(), { key: "a" });
    fireEvent.keyDown(dropZone(), { key: "Tab" });

    expect(click).not.toHaveBeenCalled();
  });

  it("accepts a dropped file", () => {
    const onFile = vi.fn();
    renderPanel({ onFile });
    const file = kmlFile();

    fireEvent.drop(dropZone(), { dataTransfer: { files: [file] } });

    expect(onFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  it("ignores a drop that carries no file", () => {
    const onFile = vi.fn();
    renderPanel({ onFile });

    fireEvent.drop(dropZone(), { dataTransfer: { files: [] } });

    expect(onFile).not.toHaveBeenCalled();
  });

  it("highlights the zone while a file is dragged over it", () => {
    renderPanel();
    const zone = dropZone();

    fireEvent.dragEnter(zone, { dataTransfer: { files: [] } });
    expect(zone).toHaveClass("dragover");

    fireEvent.dragLeave(zone);
    expect(zone).not.toHaveClass("dragover");

    fireEvent.dragOver(zone, { dataTransfer: { files: [] } });
    expect(zone).toHaveClass("dragover");

    fireEvent.drop(zone, { dataTransfer: { files: [] } });
    expect(zone).not.toHaveClass("dragover");
  });

  describe("while busy", () => {
    it("refuses a drop", () => {
      const onFile = vi.fn();
      renderPanel({ busy: true, onFile });

      fireEvent.drop(dropZone(), { dataTransfer: { files: [kmlFile()] } });

      expect(onFile).not.toHaveBeenCalled();
    });

    it("refuses to open the picker by click or key", async () => {
      renderPanel({ busy: true });
      const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});

      await userEvent.click(dropZone());
      fireEvent.keyDown(dropZone(), { key: "Enter" });

      expect(click).not.toHaveBeenCalled();
    });
  });
});
