/**
 * The search box's side of a search result shown as a temporary marker —
 * DEV-379.
 *
 * Picking a result hands the place to the parent (which marks it on the map)
 * and leaves the box saying which result that is, without asking Places about
 * it again. The × empties the box and, while a marker is up, asks for it to be
 * taken away. When the parent takes the marker away itself — something was
 * added to the map — the box lets go of the result's text, but never of a new
 * search typed meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { SearchPanel } from "../src/components/SearchPanel";

const fetchSuggestions = vi.fn();

function prediction(main: string, secondary: string, placeId: string, coords: { lat: number; lng: number }) {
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
        fetchFields: vi.fn(async () => ({})),
      }),
    },
  };
}

const MAIN_ST = prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 });
const BROADWAY = prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.72, lng: -73.99 });

beforeEach(() => {
  fetchSuggestions.mockReset().mockResolvedValue({ suggestions: [MAIN_ST, BROADWAY] });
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

type Props = ComponentProps<typeof SearchPanel>;

function renderPanel(overrides: Partial<Props> = {}) {
  const props: Props = {
    mapsStatus: "ready",
    mapsError: "",
    mapTick: 0,
    getMap: () => null,
    onSelectResult: vi.fn(),
    resultShown: false,
    onClearResult: vi.fn(),
    ...overrides,
  };
  const view = render(<SearchPanel {...props} />);
  return {
    props,
    /** Re-render as the parent would, with the marker up or down. */
    marker: (shown: boolean) => view.rerender(<SearchPanel {...props} resultShown={shown} />),
  };
}

const searchBox = () => screen.getByRole("combobox", { name: /Search an address/i });

async function pick(user: ReturnType<typeof userEvent.setup>, typed: string, name: RegExp) {
  await user.clear(searchBox());
  await user.type(searchBox(), typed);
  await user.click(await screen.findByRole("option", { name }));
}

describe("picking a result", () => {
  it("hands the place over to be marked, and nothing else", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await pick(user, "620", /620 Main Street/);

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 34.05,
        lon: -118.24,
        name: "620 Main Street",
      }),
    );
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
    expect(props.onClearResult).not.toHaveBeenCalled();
  });

  it("leaves the box saying which result is marked, without looking it up again", async () => {
    const user = userEvent.setup();
    const { marker } = renderPanel();

    await pick(user, "620", /620 Main Street/);
    await waitFor(() => expect(searchBox()).toHaveValue("620 Main Street, Los Angeles, CA, USA"));
    marker(true);
    const asked = fetchSuggestions.mock.calls.length;

    // Longer than the box's debounce, so a lookup would have gone out by now.
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(fetchSuggestions).toHaveBeenCalledTimes(asked);
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("hands over each new pick, so the parent can replace the one before", async () => {
    const user = userEvent.setup();
    const { props, marker } = renderPanel();

    await pick(user, "620", /620 Main Street/);
    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(1));
    marker(true);
    await pick(user, "620 b", /620 Broadway/);

    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(2));
    expect(props.onSelectResult).toHaveBeenLastCalledWith({
      lat: 40.72,
      lon: -73.99,
      name: "620 Broadway",
    });
    expect(searchBox()).toHaveValue("620 Broadway, New York, NY, USA");
  });
});

describe("the box's ×", () => {
  it("is only there when there is something to clear", async () => {
    const user = userEvent.setup();
    const { marker } = renderPanel();
    expect(screen.queryByRole("button", { name: /Clear search/ })).not.toBeInTheDocument();

    await user.type(searchBox(), "6");
    expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();

    await user.clear(searchBox());
    marker(true);
    expect(screen.getByRole("button", { name: "Clear search and its marker" })).toBeInTheDocument();
  });

  it("empties the box and asks for the marker to go", async () => {
    const user = userEvent.setup();
    const { props, marker } = renderPanel();
    await pick(user, "620", /620 Main Street/);
    await waitFor(() => expect(searchBox()).not.toHaveValue("620"));
    marker(true);

    await user.click(screen.getByRole("button", { name: "Clear search and its marker" }));

    expect(searchBox()).toHaveValue("");
    expect(props.onClearResult).toHaveBeenCalledTimes(1);
  });

  it("only empties the box when there is no marker to take away", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();
    await user.type(searchBox(), "620");
    await screen.findAllByRole("option");

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(searchBox()).toHaveValue("");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(props.onClearResult).not.toHaveBeenCalled();
  });
});

describe("when the marker is taken away by something added to the map", () => {
  it("lets go of the result's text", async () => {
    const user = userEvent.setup();
    const { marker } = renderPanel();
    await pick(user, "620", /620 Main Street/);
    await waitFor(() => expect(searchBox()).toHaveValue("620 Main Street, Los Angeles, CA, USA"));
    marker(true);

    marker(false);

    expect(searchBox()).toHaveValue("");
  });

  it("keeps a new search typed meanwhile", async () => {
    const user = userEvent.setup();
    const { marker } = renderPanel();
    await pick(user, "620", /620 Main Street/);
    await waitFor(() => expect(searchBox()).toHaveValue("620 Main Street, Los Angeles, CA, USA"));
    marker(true);
    await user.clear(searchBox());
    await user.type(searchBox(), "elm st");

    marker(false);

    expect(searchBox()).toHaveValue("elm st");
  });
});
