import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TEMPLATES_UPDATED_EVENT,
  clearDashboardTemplates,
  collectTemplates,
  getDashboardTemplates,
  isDashboardSettled,
  loadDashboardTemplates,
} from "./dashboardTemplates";

const tile = { entity: "[[entity]]", type: "tile" };

const templateCard = (name, extra = {}) => ({
  card: tile,
  name,
  type: "custom:streamline-template-card",
  ...extra,
});

describe("collectTemplates", () => {
  it("returns nothing for a missing config", () => {
    expect(collectTemplates(undefined)).toEqual({});
    expect(collectTemplates(null)).toEqual({});
    expect(collectTemplates({})).toEqual({});
  });

  it("reads the streamline_templates block", () => {
    const config = { streamline_templates: { my_tile: { card: tile } } };

    expect(collectTemplates(config)).toEqual({ my_tile: { card: tile } });
  });

  it("reads template cards in views, sections and nested cards", () => {
    const config = {
      views: [
        { cards: [templateCard("in_view", { default: [{ entity: "sun.sun" }] })] },
        { sections: [{ cards: [{ type: "heading" }, templateCard("in_section")] }] },
        { cards: [{ cards: [{ card: templateCard("nested") }], type: "vertical-stack" }] },
      ],
    };

    expect(collectTemplates(config)).toEqual({
      in_section: { card: tile },
      in_view: { card: tile, default: [{ entity: "sun.sun" }] },
      nested: { card: tile },
    });
  });

  it("keeps only the template keys of a template card", () => {
    const config = {
      views: [
        {
          cards: [
            templateCard("clean", {
              grid_options: { columns: 12 },
              preview_variables: { answer: 1 },
            }),
          ],
        },
      ],
    };

    expect(collectTemplates(config)).toEqual({ clean: { card: tile } });
  });

  it("ignores template cards without a name and does not search template bodies", () => {
    const config = {
      views: [
        {
          cards: [
            { card: tile, type: "custom:streamline-template-card" },
            templateCard("outer", { card: { cards: [templateCard("inner")], type: "grid" } }),
          ],
        },
      ],
    };

    expect(Object.keys(collectTemplates(config))).toEqual(["outer"]);
  });

  it("lets a template card win over the block and caches per config object", () => {
    const config = {
      streamline_templates: { same: { card: { type: "markdown" } } },
      views: [{ cards: [templateCard("same")] }],
    };

    const first = collectTemplates(config);

    expect(first.same).toEqual({ card: tile });
    expect(collectTemplates(config)).toBe(first);
  });
});

describe("loadDashboardTemplates", () => {
  let callWS = null;
  let eventCallback = null;
  let unsubscribe = null;

  const mountHass = () => {
    const root = document.createElement("home-assistant");
    root.hass = {
      callWS,
      connection: {
        subscribeEvents: vi.fn((callback) => {
          eventCallback = callback;

          return Promise.resolve(unsubscribe);
        }),
      },
    };
    document.body.appendChild(root);

    return root;
  };

  beforeEach(() => {
    callWS = vi.fn(() => Promise.resolve({ views: [{ cards: [templateCard("remote_tile")] }] }));
    eventCallback = null;
    unsubscribe = vi.fn();
  });

  afterEach(() => {
    clearDashboardTemplates();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("loads the templates of another dashboard over the websocket, once", async () => {
    mountHass();

    expect(isDashboardSettled("my-templates")).toBe(false);

    await Promise.all([
      loadDashboardTemplates("my-templates"),
      loadDashboardTemplates("my-templates"),
    ]);

    expect(callWS).toHaveBeenCalledTimes(1);
    expect(callWS).toHaveBeenCalledWith({ type: "lovelace/config", url_path: "my-templates" });
    expect(isDashboardSettled("my-templates")).toBe(true);
    expect(getDashboardTemplates("my-templates")).toEqual({ remote_tile: { card: tile } });
  });

  it("settles with no templates and a warning when the dashboard cannot be read", async () => {
    callWS = vi.fn(() => Promise.reject(new Error("config_not_found")));
    mountHass();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(loadDashboardTemplates("missing")).resolves.toBe(true);

    expect(isDashboardSettled("missing")).toBe(true);
    expect(getDashboardTemplates("missing")).toEqual({});
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("reloads and announces the templates when that dashboard is saved", async () => {
    mountHass();
    await loadDashboardTemplates("my-templates");
    await Promise.resolve();

    const updated = vi.fn();
    window.addEventListener(TEMPLATES_UPDATED_EVENT, updated);

    // Another dashboard was saved: nothing to do
    eventCallback({ data: { url_path: "other-dashboard" } });
    await vi.waitFor(() => expect(callWS).toHaveBeenCalledTimes(1));

    // Saved without a change to the templates: reloaded, not announced
    eventCallback({ data: { url_path: "my-templates" } });
    await vi.waitFor(() => expect(callWS).toHaveBeenCalledTimes(2));
    expect(updated).not.toHaveBeenCalled();

    callWS.mockImplementation(() =>
      Promise.resolve({ views: [{ cards: [templateCard("changed_tile")] }] }),
    );
    eventCallback({ data: { url_path: "my-templates" } });
    await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1));

    expect(getDashboardTemplates("my-templates")).toEqual({ changed_tile: { card: tile } });
    window.removeEventListener(TEMPLATES_UPDATED_EVENT, updated);
  });
});
