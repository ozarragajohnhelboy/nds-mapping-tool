import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouteUploadPanel } from "./RouteUploadPanel";

const defaults = {
  fileName: "",
  busy: false,
  statusMessage: "Upload one route list.",
  statusIsError: false,
  onFile: vi.fn(),
};

const renderPanel = (overrides: Partial<typeof defaults> = {}) =>
  render(<RouteUploadPanel {...defaults} {...overrides} onFile={overrides.onFile ?? vi.fn()} />);

const uploadButton = () => screen.getByRole("button", { name: /Upload route list/i });
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const routeCsv = () =>
  new File(["Main Road,Beginning,Ending"], "routes.csv", { type: "text/csv" });

describe("RouteUploadPanel", () => {
  /** A route list holds both ends of every route, so there is nothing to pair
   *  a second file against — and no second button asking for one. */
  it("asks for one file, not a beginning and an ending", () => {
    renderPanel();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByText(/Beginning/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ending/i)).not.toBeInTheDocument();
  });

  it("shows the status message", () => {
    renderPanel({ statusMessage: "3 routes added, each with an ATR pin at its middle." });
    expect(
      screen.getByText("3 routes added, each with an ATR pin at its middle."),
    ).toBeInTheDocument();
  });

  it("marks the status as a warning when it is an error", () => {
    const { container } = renderPanel({ statusMessage: "No routes found.", statusIsError: true });
    expect(container.querySelector(".hint-warn")).toHaveTextContent("No routes found.");
  });

  it("accepts only the supported extensions", () => {
    renderPanel();
    expect(fileInput()).toHaveAttribute("accept", ".csv,.xlsx");
  });

  it("names the file it is holding, and says what it wants until it has one", () => {
    const { rerender } = renderPanel();
    expect(screen.getByText("Drop CSV / XLSX or click")).toBeInTheDocument();

    rerender(<RouteUploadPanel {...defaults} fileName="routes.csv" />);
    expect(screen.getByText("routes.csv")).toBeInTheDocument();
    expect(uploadButton()).toHaveClass("loaded");
  });

  it("hands the chosen file to the parent", async () => {
    const onFile = vi.fn();
    renderPanel({ onFile });
    const file = routeCsv();

    await userEvent.upload(fileInput(), file);

    expect(onFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  /** Re-uploading the same corrected list has to re-run the import, and it
   *  cannot if the input still counts that name as its current value. */
  it("clears the input so the same file can be picked again", async () => {
    renderPanel();
    await userEvent.upload(fileInput(), routeCsv());
    expect(fileInput().value).toBe("");
  });

  it("cannot be used again while an import is running", () => {
    renderPanel({ busy: true });
    expect(uploadButton()).toBeDisabled();
  });

  /** Dropped as well as picked — the way the pins upload has always taken one. */
  describe("dropping a file onto it", () => {
    it("hands the dropped file to the parent", () => {
      const onFile = vi.fn();
      renderPanel({ onFile });
      const file = routeCsv();

      fireEvent.drop(uploadButton(), { dataTransfer: { files: [file] } });

      expect(onFile).toHaveBeenCalledExactlyOnceWith(file);
    });

    it("ignores a drop that carries no file", () => {
      const onFile = vi.fn();
      renderPanel({ onFile });

      fireEvent.drop(uploadButton(), { dataTransfer: { files: [] } });

      expect(onFile).not.toHaveBeenCalled();
    });

    it("lights the button while a file is dragged over it", () => {
      renderPanel();

      fireEvent.dragEnter(uploadButton(), { dataTransfer: { files: [] } });
      expect(uploadButton()).toHaveClass("dragover");

      fireEvent.dragLeave(uploadButton());
      expect(uploadButton()).not.toHaveClass("dragover");

      fireEvent.dragOver(uploadButton(), { dataTransfer: { files: [] } });
      expect(uploadButton()).toHaveClass("dragover");

      fireEvent.drop(uploadButton(), { dataTransfer: { files: [] } });
      expect(uploadButton()).not.toHaveClass("dragover");
    });

    it("is refused while an import is already running", () => {
      const onFile = vi.fn();
      renderPanel({ busy: true, onFile });

      fireEvent.drop(uploadButton(), { dataTransfer: { files: [routeCsv()] } });

      expect(onFile).not.toHaveBeenCalled();
    });
  });
});
