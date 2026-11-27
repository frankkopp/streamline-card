import deepEqual from "./deepEqual-helper";

/**
 * Templates that live in a dashboard instead of in a file under `www`.
 *
 * A dashboard config is only served over the authenticated websocket
 * (`lovelace/config`), while everything under `/config/www` is served without
 * a login. Two ways to declare templates are read here, from the current
 * dashboard as well as from a dashboard named by `streamline_templates_dashboard`:
 *  - the `streamline_templates` block at the top of the dashboard config
 *  - `custom:streamline-template-card` cards anywhere in its views
 */

export const TEMPLATE_CARD_TYPE = "custom:streamline-template-card";
export const TEMPLATES_UPDATED_EVENT = "streamline-templates-updated";

const HASS_WAIT_STEP_MS = 100;
const HASS_WAIT_MAX_MS = 5000;

const collectedCache = new WeakMap();
const sources = new Map();

export const templateFromCard = (cardConfig) => {
  const template = {};

  ["default", "card", "element", "badge"].forEach((key) => {
    if (cardConfig[key] !== undefined) {
      template[key] = cardConfig[key];
    }
  });

  return template;
};

const visit = (node, templates) => {
  if (Array.isArray(node)) {
    node.forEach((item) => visit(item, templates));
    return;
  }

  if (node === null || typeof node !== "object") {
    return;
  }

  if (node.type === TEMPLATE_CARD_TYPE) {
    // The body of a template is not searched: a template cannot declare another one
    if (typeof node.name === "string" && node.name !== "") {
      templates[node.name] = templateFromCard(node);
    }
    return;
  }

  Object.values(node).forEach((value) => visit(value, templates));
};

/**
 * All templates a dashboard config declares. Template cards win over an entry
 * of the same name in the `streamline_templates` block.
 */
export const collectTemplates = (config) => {
  if (config === null || typeof config !== "object") {
    return {};
  }

  if (collectedCache.has(config) === false) {
    const templates = { ...config.streamline_templates };
    visit(config.views, templates);
    collectedCache.set(config, templates);
  }

  return collectedCache.get(config);
};

const findHass = () =>
  document.querySelector("home-assistant")?.hass ?? document.querySelector("hc-main")?.hass;

const waitForHass = async () => {
  let waited = 0;
  let hass = findHass();

  while (typeof hass?.callWS !== "function" && waited < HASS_WAIT_MAX_MS) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, HASS_WAIT_STEP_MS);
    });
    waited += HASS_WAIT_STEP_MS;
    hass = findHass();
  }

  if (typeof hass?.callWS !== "function") {
    throw new Error("no Home Assistant connection");
  }

  return hass;
};

const fetchDashboardTemplates = async (urlPath) => {
  const hass = await waitForHass();
  const config = await hass.callWS({ type: "lovelace/config", url_path: urlPath });

  return collectTemplates(config);
};

const warn = (urlPath, error) => {
  // eslint-disable-next-line no-console
  console.warn(
    `[streamline-card] Could not load templates from dashboard "${urlPath}": ${error?.message ?? error}`,
  );
};

const refresh = async (urlPath, source) => {
  try {
    const templates = await fetchDashboardTemplates(urlPath);

    if (deepEqual(source.templates, templates) === false) {
      source.templates = templates;
      window.dispatchEvent(new CustomEvent(TEMPLATES_UPDATED_EVENT, { detail: { urlPath } }));
    }
  } catch (error) {
    warn(urlPath, error);
  }
};

const subscribe = async (urlPath, source) => {
  try {
    const hass = findHass();
    if (typeof hass?.connection?.subscribeEvents !== "function") {
      return;
    }

    source.unsubscribe = await hass.connection.subscribeEvents((event) => {
      if (event?.data?.url_path === urlPath) {
        refresh(urlPath, source);
      }
    }, "lovelace_updated");
  } catch (error) {
    warn(urlPath, error);
  }
};

export const getDashboardTemplates = (urlPath) => sources.get(urlPath)?.templates ?? {};

export const isDashboardSettled = (urlPath) => sources.get(urlPath)?.settled === true;

/**
 * Load the templates of another dashboard once, then keep them current: the
 * returned promise always resolves, a dashboard that cannot be read gives no
 * templates and a console warning.
 */
export const loadDashboardTemplates = (urlPath) => {
  let source = sources.get(urlPath);

  if (source === undefined) {
    source = { promise: null, settled: false, templates: {}, unsubscribe: null };
    sources.set(urlPath, source);

    const current = source;
    current.promise = fetchDashboardTemplates(urlPath)
      .then((templates) => {
        current.templates = templates;
      })
      .catch((error) => warn(urlPath, error))
      .then(() => {
        current.settled = true;
        subscribe(urlPath, current);

        return true;
      });
  }

  return source.promise;
};

export const clearDashboardTemplates = () => {
  sources.forEach((source) => source.unsubscribe?.());
  sources.clear();
};
