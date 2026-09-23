import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SignInScreen } from "./SignInScreen";

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SignInScreen", () => {
  it("asks Is this you only once the username is close, then Yes reveals the password", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = new URL(url, "http://localhost").searchParams.get("q");
        if (q === "acme.jsm") {
          return jsonResponse({ match: { username: "acme.jsmith", name: "John Smith" } });
        }
        return jsonResponse({ match: null });
      }),
    );

    render(<SignInScreen onPasswordLogin={vi.fn()} invalidCredentials={false} error="" />);
    const username = screen.getByLabelText("Username");

    fireEvent.change(username, { target: { value: "ac" } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(screen.queryByText(/Is this you/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();

    fireEvent.change(username, { target: { value: "acme.jsm" } });
    expect(await screen.findByText(/Is this you/)).toBeInTheDocument();
    expect(screen.getByText("John Smith")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(username).toHaveValue("acme.jsmith");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByText(/Is this you/)).not.toBeInTheDocument();
  });

  it("keeps the typed username and shows the password when they answer No", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ match: { username: "acme.jsmith", name: "John Smith" } })),
    );

    render(<SignInScreen onPasswordLogin={vi.fn()} invalidCredentials={false} error="" />);
    const username = screen.getByLabelText("Username");
    fireEvent.change(username, { target: { value: "acme.jsm" } });
    expect(await screen.findByText(/Is this you/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(username).toHaveValue("acme.jsm");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByText(/Is this you/)).not.toBeInTheDocument();
  });

  it("asks Is this you immediately when this browser already signed in that partner", () => {
    localStorage.setItem(
      "mappingTool_lastExternal",
      JSON.stringify({ username: "acme.jsmith", name: "John Smith" }),
    );
    render(<SignInScreen onPasswordLogin={vi.fn()} invalidCredentials={false} error="" />);

    expect(screen.getByText(/Is this you/)).toBeInTheDocument();
    expect(screen.getByText("John Smith")).toBeInTheDocument();
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByLabelText("Username")).toHaveValue("acme.jsmith");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("returns to the username field when the remembered name is declined", () => {
    localStorage.setItem(
      "mappingTool_lastExternal",
      JSON.stringify({ username: "acme.jsmith", name: "John Smith" }),
    );
    render(<SignInScreen onPasswordLogin={vi.fn()} invalidCredentials={false} error="" />);
    fireEvent.click(screen.getByRole("button", { name: "No" }));

    expect(screen.queryByText(/Is this you/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveValue("");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(localStorage.getItem("mappingTool_lastExternal")).toContain("John Smith");
  });
});
