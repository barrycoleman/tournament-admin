import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { ShortcutLegend } from "../../src/matchControl/ShortcutLegend";

function renderLegend(open: boolean) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  return render(
    <I18nextProvider i18n={i18n}>
      <ShortcutLegend open={open} />
    </I18nextProvider>
  );
}

describe("ShortcutLegend", () => {
  it("renders nothing when closed", () => {
    renderLegend(false);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("exposes each key to assistive tech, not just the action", () => {
    renderLegend(true);
    const terms = screen.getAllByRole("term");
    expect(terms.map((term) => term.textContent)).toContain("Space");
    expect(terms.map((term) => term.textContent)).toContain("V");
    expect(screen.getByText("Open the current match's violations")).toBeInTheDocument();
    for (const kbd of document.querySelectorAll("kbd")) expect(kbd).not.toHaveAttribute("aria-hidden");
  });
});
