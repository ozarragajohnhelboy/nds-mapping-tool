import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SidebarUserMenu } from "./SidebarUserMenu";

describe("SidebarUserMenu", () => {
  it("keeps Log out hidden until the name is clicked, then opens the menu upward", () => {
    const onLogout = vi.fn();
    render(
      <SidebarUserMenu
        name="John Helboy Ozarraga"
        detail="Windows account"
        title="Signed in as John Helboy Ozarraga"
        onLogout={onLogout}
      />,
    );

    expect(screen.queryByRole("menuitem", { name: "Log out" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /John Helboy Ozarraga/ }));
    const item = screen.getByRole("menuitem", { name: "Log out" });
    expect(item.closest("[data-placement]")).toHaveAttribute("data-placement", "above");

    fireEvent.click(item);
    expect(onLogout).toHaveBeenCalledOnce();
  });
});
