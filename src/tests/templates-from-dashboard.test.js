import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Templates served from a dashboard instead of from a file under `www`.
 *
 * Everything under `/config/www` is served without a login, so a template file
 * there is readable by anyone who knows its (fixed, documented) path. A
 * dashboard config is only served over the authenticated websocket.
 *
 * Expected:
 * - with `streamline_templates_dashboard` set, templates are loaded from that
 *   dashboard through `lovelace/config`, and the YAML file is not requested
 * - a `custom:streamline-template-card` declares a template and renders it with
 *   its default variables, so the card editor previews it
 */
const createCardElement = vi.fn((config) => {
  const element = document.createElement("div");
  element.setConfig = vi.fn();
  element.config = config;

  return element;
});

const tileTemplate = {
  card: { entity: "[[entity]]", name: "[[name]]", type: "tile" },
  default: [{ name: "Default name" }],
};

vi.mock("../getLovelace-helper", () => ({
  getLovelace: () => ({
    config: { streamline_templates_dashboard: "my-templates" },
  }),
  getLovelaceCast: () => null,
}));

window.loadCardHelpers = () => Promise.resolve({ createCardElement });

const callWS = vi.fn(() =>
  Promise.resolve({
    views: [
      {
        cards: [{ ...tileTemplate, name: "remote_tile", type: "custom:streamline-template-card" }],
      },
    ],
  }),
);

describe("Templates from another dashboard", () => {
  beforeAll(async () => {
    const root = document.createElement("home-assistant");
    root.hass = {
      callWS,
      connection: { subscribeEvents: vi.fn(() => Promise.resolve(() => undefined)) },
    };
    document.body.appendChild(root);

    await import("../streamline-card");
    await customElements.whenDefined("streamline-card");
    await customElements.whenDefined("streamline-template-card");
  });

  beforeEach(() => {
    createCardElement.mockClear();
  });

  it("renders a template loaded over the websocket and skips the YAML file", async () => {
    const parent = document.createElement("div");
    const element = document.createElement("streamline-card");
    parent.appendChild(element);

    element.setConfig({ template: "remote_tile", variables: { entity: "sun.sun" } });

    await vi.waitFor(() => expect(createCardElement).toHaveBeenCalledTimes(1));

    expect(callWS).toHaveBeenCalledWith({ type: "lovelace/config", url_path: "my-templates" });
    expect(createCardElement).toHaveBeenCalledWith({
      entity: "sun.sun",
      name: "Default name",
      type: "tile",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("reports a template the dashboard does not have once it has answered", () => {
    const element = document.createElement("streamline-card");

    expect(() => element.setConfig({ template: "unknown_template" })).toThrow(
      'The template "unknown_template" doesn\'t exist in streamline_templates',
    );
  });
});

describe("Template card", () => {
  it("renders its own template with the default and preview variables", () => {
    const element = document.createElement("streamline-template-card");

    element.setConfig({
      ...tileTemplate,
      name: "my_tile",
      preview_variables: { entity: "sensor.temperature" },
      type: "custom:streamline-template-card",
    });

    expect(createCardElement).toHaveBeenCalledWith({
      entity: "sensor.temperature",
      name: "Default name",
      type: "tile",
    });
  });

  it("recreates the previewed card when the template changes its card type", () => {
    const element = document.createElement("streamline-template-card");

    element.setConfig({ card: { type: "tile" }, name: "switching" });
    element.setConfig({ card: { content: "Hello", type: "markdown" }, name: "switching" });

    expect(createCardElement).toHaveBeenCalledTimes(2);
    expect(createCardElement).toHaveBeenLastCalledWith({ content: "Hello", type: "markdown" });
  });

  it("refuses a template card without a name or without a body", () => {
    const element = document.createElement("streamline-template-card");

    expect(() => element.setConfig({ card: { type: "tile" } })).toThrow("needs a name");
    expect(() => element.setConfig({ name: "empty" })).toThrow(
      "You should define either a card, an element or a badge in the template",
    );
  });

  it("has no visual editor, so Home Assistant shows its YAML editor with a preview", () => {
    const TemplateCard = customElements.get("streamline-template-card");

    expect(TemplateCard.getConfigElement).toBeUndefined();
    expect(TemplateCard.getStubConfig().name).toBe("my_template");
  });
});
