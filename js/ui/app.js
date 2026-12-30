/* js/ui/app.js
 * Frontend state and event controller for the virtual chemistry lab.
 * Pure JavaScript — no bundler or external dependencies.
 */

(function () {
  "use strict";

  if (window.__CHEM_LAB_APP_INITIALIZED__) return;
  window.__CHEM_LAB_APP_INITIALIZED__ = true;

  // --------------------------------------------------
  // Dependencies
  // --------------------------------------------------

  const CHEMICALS = window.CHEMICALS || [];
  const REACTIONS = window.REACTIONS || [];
  const ChemEngine = window.ChemEngine;
  const LabCanvas = window.LabCanvas;

  if (!ChemEngine || !LabCanvas) {
    console.error("ChemLab: ChemEngine or LabCanvas is missing.");
    return;
  }

  // --------------------------------------------------
  // DOM helpers
  // --------------------------------------------------

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    Array.from(root.querySelectorAll(selector));

  const on = (element, event, callback, options) => {
    if (element) {
      element.addEventListener(event, callback, options);
    }
  };

  const format = (value, digits = 2) =>
    Number.isFinite(Number(value))
      ? Number(value).toFixed(digits)
      : "0.00";

  // --------------------------------------------------
  // Application state
  // --------------------------------------------------

  const state = {
    vesselType: "beaker",
    selectedChemId: null,
    defaultMassG: 5.0,
    isPouring: false,
    speedMultiplier: 1,
    heaterOn: false,
    stirrerOn: false,
    vessel: ChemEngine.createVessel(500),

    activeCategory: "all",
    searchQuery: "",
    drawerOpen: false,

    animationFrame: null,
    lastFrameTime: 0,
    lastPourTime: 0,
    pourInterval: 250,
    pourPointerActive: false,
    pourCancelled: false,

    reactionLog: [],
    running: true
  };

  // --------------------------------------------------
  // DOM references
  // --------------------------------------------------

  const dom = {
    canvas: $(".lab-canvas") || $("#labCanvas") || $("canvas"),

    scaleHud: $(".scale-hud"),
    massInput: $(".scale-hud input"),
    massDisplay: $(".scale-hud .mass-value"),

    pourButton: $(".pour-button") ||
      $("#pourButton") ||
      $('[data-action="pour"]'),

    drawer: $(".tool-drawer"),
    drawerToggle: $(".tool-drawer-toggle") ||
      $(".drawer-arrow") ||
      $('[data-action="toggle-drawer"]'),

    chemicalList: $(".chemical-list") ||
      $(".tool-list") ||
      $(".drawer-content"),

    searchInput: $(".tool-search") ||
      $(".drawer-search") ||
      $('input[type="search"]'),

    categoryTabs: $$(".category-tab, [data-category]"),

    temperature: $("#temperature") ||
      $(".temperature-value") ||
      $('[data-metric="temperature"]'),

    totalMass: $("#totalMass") ||
      $(".total-mass-value") ||
      $('[data-metric="mass"]'),

    moles: $("#moles") ||
      $(".moles-value") ||
      $('[data-metric="moles"]'),

    molarity: $("#molarity") ||
      $(".molarity-value") ||
      $('[data-metric="molarity"]'),

    reactionLog: $("#reactionLog") ||
      $(".reaction-log"),

    heaterButton: $(".heater-button") ||
      $('[data-action="heater"]'),

    stirrerButton: $(".stirrer-button") ||
      $('[data-action="stirrer"]'),

    speedButtons: $$("[data-speed]"),

    vesselButtons: $$("[data-vessel]")
  };

  // --------------------------------------------------
  // Chemical helpers
  // --------------------------------------------------

  function getChemical(id) {
    return CHEMICALS.find(
      chemical => String(chemical.id) === String(id)
    ) || null;
  }

  function getChemicalName(id) {
    const chemical = getChemical(id);
    return chemical ? chemical.name : id;
  }

  function getChemicalCategory(chemical) {
    return String(
      chemical.category ||
      chemical.type ||
      "chemicals"
    ).toLowerCase();
  }

  function isHazardous(chemical) {
    return chemical.hazard === true;
  }

  function getTools() {
    return [
      {
        id: "heater",
        name: "Heater",
        category: "tools",
        type: "tool"
      },
      {
        id: "stirrer",
        name: "Magnetic Stirrer",
        category: "tools",
        type: "tool"
      }
    ];
  }

  // --------------------------------------------------
  // Scale HUD
  // --------------------------------------------------

  function updateScaleHUD() {
    if (dom.scaleHud) {
      dom.scaleHud.style.display = state.selectedChemId
        ? ""
        : "none";
    }

    if (dom.massInput) {
      dom.massInput.value = format(state.defaultMassG, 1);
    }

    if (dom.massDisplay) {
      dom.massDisplay.textContent =
        format(state.defaultMassG, 1) + " g";
    }
  }

  function setDefaultMass(value) {
    const mass = Number(value);

    if (!Number.isFinite(mass)) return;
    if (mass <= 0 || mass > 10000) return;

    state.defaultMassG = Math.round(mass * 10) / 10;
    updateScaleHUD();
  }

  function bindScaleHUD() {
    on(dom.massInput, "input", event => {
      const value = Number(event.target.value);

      if (Number.isFinite(value) && value > 0) {
        state.defaultMassG = value;

        if (dom.massDisplay) {
          dom.massDisplay.textContent =
            format(value, 1) + " g";
        }
      }
    });

    on(dom.massInput, "change", () => {
      updateScaleHUD();
    });

    on(dom.scaleHud, "click", event => {
      if (event.target === dom.scaleHud &&
          dom.massInput) {
        dom.massInput.focus();
      }
    });

    updateScaleHUD();
  }

  // --------------------------------------------------
  // Vessel and chemical selection
  // --------------------------------------------------

  function selectChemical(id) {
    const chemical = getChemical(id);
    if (!chemical) return;

    state.selectedChemId = chemical.id;

    updateScaleHUD();
    renderChemicalList();

    document.dispatchEvent(
      new CustomEvent("chem:selectionChanged", {
        detail: { chemical, state }
      })
    );
  }

  function selectVessel(type) {
    if (!type) return;

    state.vesselType = type;

    $$(".selected[data-vessel]").forEach(element => {
      element.classList.remove("selected");
    });

    const button = $(`[data-vessel="${type}"]`);

    if (button) {
      button.classList.add("selected");
    }

    if (typeof LabCanvas.setVesselType === "function") {
      LabCanvas.setVesselType(type);
    }

    if (typeof LabCanvas.setVessel === "function") {
      LabCanvas.setVessel(state.vessel);
    }
  }

  // --------------------------------------------------
  // Pouring system
  // --------------------------------------------------

  function addChemical(massG) {
    if (!state.selectedChemId) return false;

    const chemical = getChemical(state.selectedChemId);
    if (!chemical) return false;

    const mass = Number(massG);

    if (!Number.isFinite(mass) || mass <= 0) {
      return false;
    }

    try {
      let result;

      if (typeof ChemEngine.addChemical === "function") {
        result = ChemEngine.addChemical(
          state.vessel,
          state.selectedChemId,
          mass
        );
      } else if (typeof ChemEngine.pour === "function") {
        result = ChemEngine.pour(
          state.vessel,
          state.selectedChemId,
          mass
        );
      } else {
        console.error(
          "ChemLab: ChemEngine has no addChemical or pour method."
        );
        return false;
      }

      if (result === false) return false;

      if (result && typeof result === "object") {
        if (result.vessel) {
          state.vessel = result.vessel;
        }

        if (Array.isArray(result.logs)) {
          result.logs.forEach(addReactionLog);
        }

        if (Array.isArray(result.reactions)) {
          result.reactions.forEach(addReactionLog);
        }
      }

      document.dispatchEvent(
        new CustomEvent("chem:chemicalAdded", {
          detail: {
            chemical,
            massG: mass,
            vessel: state.vessel
          }
        })
      );

      return true;
    } catch (error) {
      console.error("ChemLab: Pour failed.", error);
      return false;
    }
  }

  function pourOnce() {
    if (!state.selectedChemId) return;

    addChemical(state.defaultMassG);
    renderMetrics();
  }

  function startPouring() {
    if (!state.selectedChemId) return;
    if (state.isPouring) return;

    state.isPouring = true;
    state.pourCancelled = false;
    state.lastPourTime = performance.now();

    if (dom.pourButton) {
      dom.pourButton.classList.add("pouring");
    }

    pourOnce();
  }

  function stopPouring() {
    if (!state.isPouring) return;

    state.isPouring = false;

    if (dom.pourButton) {
      dom.pourButton.classList.remove("pouring");
    }
  }

  function handlePourPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) {
      return;
    }

    if (!state.selectedChemId) return;

    event.preventDefault();

    state.pourPointerActive = true;
    state.pourCancelled = false;

    startPouring();

    if (event.currentTarget &&
        typeof event.currentTarget.setPointerCapture === "function" &&
        event.pointerId !== undefined) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch (_) {
        // Pointer capture is optional.
      }
    }
  }

  function handlePourPointerUp() {
    state.pourPointerActive = false;
    stopPouring();
  }

  function bindPourControls() {
    const targets = [
      dom.pourButton,
      dom.canvas
    ].filter(Boolean);

    targets.forEach(target => {
      on(target, "pointerdown", handlePourPointerDown);
      on(target, "pointerup", handlePourPointerUp);
      on(target, "pointercancel", handlePourPointerUp);
      on(target, "lostpointercapture", handlePourPointerUp);

      on(target, "mousedown", event => {
        if ("PointerEvent" in window) return;
        handlePourPointerDown(event);
      });

      on(target, "mouseup", () => {
        if ("PointerEvent" in window) return;
        handlePourPointerUp();
      });

      on(target, "mouseleave", () => {
        if (state.pourPointerActive) {
          handlePourPointerUp();
        }
      });

      on(target, "touchstart", event => {
        if ("PointerEvent" in window) return;
        handlePourPointerDown(event);
      }, { passive: false });

      on(target, "touchend", () => {
        if ("PointerEvent" in window) return;
        handlePourPointerUp();
      });

      on(target, "touchcancel", handlePourPointerUp);
    });

    // Prevent context menu during long press.
    on(dom.pourButton, "contextmenu", event => {
      event.preventDefault();
    });

    on(document, "pointerup", handlePourPointerUp);
    on(document, "pointercancel", handlePourPointerUp);
    on(window, "blur", handlePourPointerUp);

    // Canvas and button taps are handled by pointerdown.
    // A short tap therefore adds exactly one portion.
  }

  // --------------------------------------------------
  // Tool drawer
  // --------------------------------------------------

  function toggleDrawer(force) {
    state.drawerOpen = typeof force === "boolean"
      ? force
      : !state.drawerOpen;

    if (dom.drawer) {
      dom.drawer.classList.toggle(
        "open",
        state.drawerOpen
      );

      dom.drawer.setAttribute(
        "aria-expanded",
        String(state.drawerOpen)
      );
    }

    if (dom.drawerToggle) {
      dom.drawerToggle.classList.toggle(
        "active",
        state.drawerOpen
      );

      dom.drawerToggle.setAttribute(
        "aria-expanded",
        String(state.drawerOpen)
      );
    }
  }

  function setCategory(category) {
    state.activeCategory = String(category || "all")
      .toLowerCase();

    dom.categoryTabs.forEach(tab => {
      const active =
        String(tab.dataset.category || "all").toLowerCase() ===
        state.activeCategory;

      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });

    renderChemicalList();
  }

  function matchesSearch(item, query) {
    if (!query) return true;

    const searchable = [
      item.name,
      item.formula,
      item.id,
      item.category,
      item.type,
      item.description
    ].filter(Boolean).join(" ").toLowerCase();

    return searchable.includes(query);
  }

  function matchesCategory(item) {
    if (state.activeCategory === "all") return true;

    const category = getChemicalCategory(item);

    if (state.activeCategory === "tools") {
      return item.type === "tool";
    }

    return category === state.activeCategory ||
      String(item.type || "").toLowerCase() ===
      state.activeCategory;
  }

  function createListItem(item) {
    const element = document.createElement("button");

    element.type = "button";
    element.className = "chemical-item";

    if (String(item.id) === String(state.selectedChemId)) {
      element.classList.add("selected");
    }

    element.dataset.chemId = item.id;

    const name = document.createElement("span");
    name.className = "chemical-name";
    name.textContent = item.name;

    element.appendChild(name);

    if (isHazardous(item)) {
      const badge = document.createElement("span");

      badge.className = "hazard-badge";
      badge.textContent = "☠";
      badge.title = "Hazardous chemical";
      badge.setAttribute("aria-label", "Hazardous");

      element.appendChild(badge);
    }

    if (item.formula) {
      const formula = document.createElement("span");

      formula.className = "chemical-formula";
      formula.textContent = item.formula;

      element.appendChild(formula);
    }

    on(element, "click", () => {
      selectChemical(item.id);
    });

    return element;
  }

  function renderChemicalList() {
    if (!dom.chemicalList) return;

    const query = state.searchQuery.trim().toLowerCase();

    const items = [
      ...CHEMICALS,
      ...getTools()
    ].filter(item => {
      return matchesCategory(item) &&
        matchesSearch(item, query);
    });

    dom.chemicalList.replaceChildren();

    if (!items.length) {
      const empty = document.createElement("div");

      empty.className = "empty-results";
      empty.textContent = "No matching items found.";

      dom.chemicalList.appendChild(empty);
      return;
    }

    items.forEach(item => {
      dom.chemicalList.appendChild(
        createListItem(item)
      );
    });
  }

  function bindDrawer() {
    on(dom.drawerToggle, "click", () => {
      toggleDrawer();
    });

    dom.categoryTabs.forEach(tab => {
      on(tab, "click", () => {
        setCategory(tab.dataset.category || "all");
      });
    });

    on(dom.searchInput, "input", event => {
      state.searchQuery = event.target.value || "";
      renderChemicalList();
    });

    renderChemicalList();
  }

  // --------------------------------------------------
  // Heater and stirrer
  // --------------------------------------------------

  function setHeater(enabled) {
    state.heaterOn = Boolean(enabled);

    if (typeof ChemEngine.setHeater === "function") {
      ChemEngine.setHeater(state.vessel, state.heaterOn);
    }

    if (dom.heaterButton) {
      dom.heaterButton.classList.toggle(
        "active",
        state.heaterOn
      );
    }
  }

  function setStirrer(enabled) {
    state.stirrerOn = Boolean(enabled);

    if (typeof ChemEngine.setStirrer === "function") {
      ChemEngine.setStirrer(state.vessel, state.stirrerOn);
    }

    if (dom.stirrerButton) {
      dom.stirrerButton.classList.toggle(
        "active",
        state.stirrerOn
      );
    }
  }

  function bindTools() {
    on(dom.heaterButton, "click", () => {
      setHeater(!state.heaterOn);
    });

    on(dom.stirrerButton, "click", () => {
      setStirrer(!state.stirrerOn);
    });
  }

  // --------------------------------------------------
  // Simulation speed
  // --------------------------------------------------

  function setSpeed(multiplier) {
    const speed = Number(multiplier);

    if (![1, 2, 5].includes(speed)) return;

    state.speedMultiplier = speed;

    dom.speedButtons.forEach(button => {
      const active = Number(button.dataset.speed) === speed;

      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function bindSpeedControls() {
    dom.speedButtons.forEach(button => {
      on(button, "click", () => {
        setSpeed(button.dataset.speed);
      });
    });
  }

  // --------------------------------------------------
  // Reaction log
  // --------------------------------------------------

  function addReactionLog(entry) {
    let message;

    if (typeof entry === "string") {
      message = entry;
    } else if (entry && typeof entry === "object") {
      message =
        entry.message ||
        entry.description ||
        entry.name ||
        entry.reaction ||
        JSON.stringify(entry);
    } else {
      return;
    }

    if (!message) return;

    const last = state.reactionLog[
      state.reactionLog.length - 1
    ];

    if (last === message) return;

    state.reactionLog.push(String(message));

    if (state.reactionLog.length > 100) {
      state.reactionLog.shift();
    }

    renderReactionLog();
  }

  function renderReactionLog() {
    if (!dom.reactionLog) return;

    const fragment = document.createDocumentFragment();

    state.reactionLog.slice(-30).forEach(message => {
      const line = document.createElement("div");

      line.className = "reaction-log-entry";
      line.textContent = message;

      fragment.appendChild(line);
    });

    dom.reactionLog.replaceChildren(fragment);
    dom.reactionLog.scrollTop = dom.reactionLog.scrollHeight;
  }

  // --------------------------------------------------
  // Live metrics
  // --------------------------------------------------

  function getContents() {
    return Array.isArray(state.vessel.contents)
      ? state.vessel.contents
      : [];
  }

  function calculateTotalMass() {
    return getContents().reduce((total, item) => {
      return total + (Number(item.massG) || 0);
    }, 0);
  }

  function calculateTotalMoles() {
    return getContents().reduce((total, item) => {
      const chemical = getChemical(item.chemId);

      if (!chemical) return total;

      const molarMass = Number(
        chemical.molarMass ||
        chemical.molarMassG ||
        chemical.molecularWeight
      );

      if (!Number.isFinite(molarMass) || molarMass <= 0) {
        return total;
      }

      return total + (Number(item.massG) || 0) / molarMass;
    }, 0);
  }

  function calculateVolumeLiters() {
    const contents = getContents();

    const totalVolumeMl = contents.reduce((total, item) => {
      return total + (Number(item.volumeMl) || 0);
    }, 0);

    return totalVolumeMl / 1000;
  }

  function calculateMolarity() {
    const volumeL = calculateVolumeLiters();

    if (volumeL <= 0) return 0;

    return calculateTotalMoles() / volumeL;
  }

  function updateMetric(element, value, unit, digits = 2) {
    if (!element) return;

    element.textContent = format(value, digits) +
      (unit ? " " + unit : "");
  }

  function renderMetrics() {
    const temperature = Number(
      state.vessel.temperatureC ?? 25
    );

    updateMetric(
      dom.temperature,
      temperature,
      "°C",
      1
    );

    updateMetric(
      dom.totalMass,
      calculateTotalMass(),
      "g",
      2
    );

    updateMetric(
      dom.moles,
      calculateTotalMoles(),
      "mol",
      4
    );

    updateMetric(
      dom.molarity,
      calculateMolarity(),
      "mol/L",
      4
    );
  }

  // --------------------------------------------------
  // Simulation loop
  // --------------------------------------------------

  function runSimulation(timestamp) {
    if (!state.running) return;

    const deltaTime = state.lastFrameTime
      ? Math.min((timestamp - state.lastFrameTime) / 1000, 0.1)
      : 0;

    state.lastFrameTime = timestamp;

    const scaledDelta = deltaTime * state.speedMultiplier;

    // Continuous pouring.
    if (state.isPouring && state.pourPointerActive) {
      if (timestamp - state.lastPourTime >= state.pourInterval) {
        addChemical(state.defaultMassG);
        state.lastPourTime = timestamp;
      }
    }

    // Physics and chemical reactions.
    if (typeof ChemEngine.stepSimulation === "function") {
      try {
        const result = ChemEngine.stepSimulation(
          state.vessel,
          scaledDelta,
          {
            heaterOn: state.heaterOn,
            stirrerOn: state.stirrerOn,
            speedMultiplier: state.speedMultiplier,
            reactions: REACTIONS
          }
        );

        if (result && typeof result === "object") {
          if (result.vessel) {
            state.vessel = result.vessel;
          }

          if (Array.isArray(result.logs)) {
            result.logs.forEach(addReactionLog);
          }

          if (Array.isArray(result.reactions)) {
            result.reactions.forEach(addReactionLog);
          }
        }
      } catch (error) {
        console.error("ChemLab: Simulation error.", error);
      }
    }

    // Render laboratory canvas.
    if (typeof LabCanvas.render === "function") {
      try {
        LabCanvas.render(state.vessel, {
          vesselType: state.vesselType,
          selectedChemId: state.selectedChemId,
          isPouring: state.isPouring,
          heaterOn: state.heaterOn,
          stirrerOn: state.stirrerOn,
          speedMultiplier: state.speedMultiplier,
          deltaTime: scaledDelta
        });
      } catch (error) {
        console.error("ChemLab: Canvas rendering error.", error);
      }
    }

    renderMetrics();

    state.animationFrame = requestAnimationFrame(runSimulation);
  }

  // --------------------------------------------------
  // Keyboard controls
  // --------------------------------------------------

  function bindKeyboard() {
    on(document, "keydown", event => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target.isContentEditable
      ) {
        return;
      }

      if (event.key === "Escape") {
        stopPouring();
        toggleDrawer(false);
      }
    });
  }

  // --------------------------------------------------
  // Initialization
  // --------------------------------------------------

  function initialize() {
    bindScaleHUD();
    bindPourControls();
    bindDrawer();
    bindTools();
    bindSpeedControls();
    bindKeyboard();

    dom.vesselButtons.forEach(button => {
      on(button, "click", () => {
        selectVessel(button.dataset.vessel);
      });
    });

    selectVessel(state.vesselType);
    setSpeed(1);

    renderMetrics();
    renderReactionLog();
    updateScaleHUD();

    if (typeof LabCanvas.init === "function") {
      LabCanvas.init(dom.canvas, {
        vessel: state.vessel,
        vesselType: state.vesselType
      });
    }

    if (typeof LabCanvas.setVessel === "function") {
      LabCanvas.setVessel(state.vessel);
    }

    state.running = true;
    state.animationFrame = requestAnimationFrame(runSimulation);

    window.ChemLabApp = {
      state,

      selectChemical,
      selectVessel,

      pour: pourOnce,
      startPouring,
      stopPouring,

      setDefaultMass,
      setSpeed,

      setHeater,
      setStirrer,

      toggleDrawer,
      setCategory,

      renderChemicalList,
      renderMetrics,

      addReactionLog,

      destroy() {
        state.running = false;

        stopPouring();

        if (state.animationFrame !== null) {
          cancelAnimationFrame(state.animationFrame);
          state.animationFrame = null;
        }
      }
    };

    document.dispatchEvent(
      new CustomEvent("chem:appReady", {
        detail: { app: window.ChemLabApp }
      })
    );

    console.info("ChemLab: Application initialized.");
  }

  if (document.readyState === "loading") {
    on(document, "DOMContentLoaded", initialize, {
      once: true
    });
  } else {
    initialize();
  }

})();
