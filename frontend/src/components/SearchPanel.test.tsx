import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { SearchPanel } from "./SearchPanel";

/**
 * The panel talks to Places (New) directly, so the tests stand in a minimal
 * google.maps.places: a suggestion fetcher, a session token and the Place that
 * a prediction converts into.
 */
const fetchSuggestions = vi.fn();
const fetchFields = vi.fn();

function prediction(main: string, secondary: string, placeId: string, coords = { lat: 1, lng: 2 }) {
  return {
    placePrediction: {
      placeId,
      mainText: { text: main },
      secondaryText: { text: secondary },
      text: { text: `${main}, ${secondary}` },
      toPlace: () => ({
        displayName: main,
        formattedAddress: `${main}, ${secondary}`,
        location: { lat: () => coords.lat, lng: () => coords.lng },
        fetchFields,
      }),
    },
  };
}

beforeEach(() => {
  fetchSuggestions.mockReset().mockResolvedValue({ suggestions: [] });
  fetchFields.mockReset().mockResolvedValue({});
  (window as unknown as { google: unknown }).google = {
    maps: {
      places: {
        AutocompleteSessionToken: class {},
        AutocompleteSuggestion: { fetchAutocompleteSuggestions: fetchSuggestions },
      },
    },
  };
});

afterEach(() => {
  Reflect.deleteProperty(window, "google");
});

const defaults: ComponentProps<typeof SearchPanel> = {
  mapsStatus: "ready",
  mapsError: "",
  pendingPlace: null,
  clearSignal: 0,
  mapTick: 0,
  getMap: () => null,
  onPlaceSelected: vi.fn(),
  onAdd: vi.fn(),
};

const renderPanel = (overrides: Partial<typeof defaults> = {}) => {
  const props = { ...defaults, ...overrides };
  return { ...render(<SearchPanel {...props} />), props };
};

const searchBox = () => screen.getByRole("combobox", { name: /Search an address/i });

describe("SearchPanel", () => {
  it("disables the box until Maps is ready", () => {
    renderPanel({ mapsStatus: "loading" });
    expect(screen.getByLabelText(/Search an address/i)).toBeDisabled();
    expect(screen.getByText("Loading Google Maps…")).toBeInTheDocument();
  });

  it("surfaces a Maps failure in the hint", () => {
    const { container } = renderPanel({ mapsStatus: "error", mapsError: "bad key" });
    expect(container.querySelector(".hint-warn")).toHaveTextContent("bad key");
  });

  it("asks Places for predictions and lists them", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [prediction("620 Main Street", "Los Angeles, CA, USA", "p1")],
    });
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "620 main");

    expect(await screen.findByRole("option")).toHaveTextContent("620 Main Street");
    expect(screen.getByRole("option")).toHaveTextContent("Los Angeles, CA, USA");
    expect(fetchSuggestions).toHaveBeenCalledWith(
      expect.objectContaining({ input: "620 main" }),
    );
  });

  it("debounces to one request per pause, not one per keystroke", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "620");

    await waitFor(() => expect(fetchSuggestions).toHaveBeenCalledTimes(1));
  });

  it("hands the parent the coordinates of a picked result", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [prediction("620 Main Street", "Los Angeles, CA, USA", "p1", {
        lat: 34.05,
        lng: -118.24,
      })],
    });
    const onPlaceSelected = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onPlaceSelected });

    await user.type(searchBox(), "620 main");
    await user.click(await screen.findByRole("option"));

    await waitFor(() =>
      expect(onPlaceSelected).toHaveBeenCalledWith({
        lat: 34.05,
        lon: -118.24,
        name: "620 Main Street",
      }),
    );
    expect(fetchFields).toHaveBeenCalledWith({
      fields: ["displayName", "formattedAddress", "location"],
    });
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("selects with the keyboard", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("620 Main Street", "Los Angeles, CA, USA", "p1"),
        prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.7, lng: -74 }),
      ],
    });
    const onPlaceSelected = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onPlaceSelected });

    await user.type(searchBox(), "620");
    await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    await waitFor(() =>
      expect(onPlaceSelected).toHaveBeenCalledWith(
        expect.objectContaining({ name: "620 Broadway" }),
      ),
    );
  });

  it("closes the list on Escape", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [prediction("620 Main Street", "Los Angeles, CA, USA", "p1")],
    });
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "620");
    await screen.findByRole("option");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("drops the pending pick as soon as the query is edited", async () => {
    const onPlaceSelected = vi.fn();
    const user = userEvent.setup();
    renderPanel({
      onPlaceSelected,
      pendingPlace: { lat: 1, lon: 2, name: "620 Main Street" },
    });

    await user.type(searchBox(), "6");

    expect(onPlaceSelected).toHaveBeenCalledWith(null);
  });

  it("keeps quiet while the box is empty", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "a{backspace}");

    await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument());
    expect(fetchSuggestions).not.toHaveBeenCalledWith(expect.objectContaining({ input: "" }));
  });

  it("clears itself when the parent bumps the clear signal", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [prediction("620 Main Street", "Los Angeles, CA, USA", "p1")],
    });
    const user = userEvent.setup();
    const { rerender } = renderPanel();

    await user.type(searchBox(), "620");
    await screen.findByRole("option");

    rerender(<SearchPanel {...defaults} clearSignal={1} />);

    expect(searchBox()).toHaveValue("");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("only enables Add Pin once a place is pending", async () => {
    const { rerender } = renderPanel();
    expect(screen.getByRole("button", { name: /Add Pin/i })).toBeDisabled();

    rerender(
      <SearchPanel {...defaults} pendingPlace={{ lat: 1, lon: 2, name: "620 Main Street" }} />,
    );
    expect(screen.getByRole("button", { name: /Add Pin/i })).toBeEnabled();
    expect(screen.getByText("Ready to add: 620 Main Street")).toBeInTheDocument();
  });

  it("survives a rejected Places request", async () => {
    fetchSuggestions.mockRejectedValue(new Error("REQUEST_DENIED"));
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "620");

    await waitFor(() => expect(fetchSuggestions).toHaveBeenCalled());
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });
});
