/**
 * School-lab reaction data for the simulator.
 * Plain script (no bundler, works offline): <script src="js/data/reactions.js"></script>
 *
 * CONVENTIONS
 *  - reactants / products use formula-style chemical ids.
 *  - enthalpy_kJ_mol is per mole of reaction AS WRITTEN in `equation`
 *    (negative = exothermic, positive = endothermic). Values are approximate,
 *    for standard conditions, and suited to simulation rather than lab reference.
 *  - minTemp_C is the simulation trigger temperature. 0 means "reacts on mixing".
 *  - colorHex is the dominant visible colour of the mixture, solid or flame.
 *  - gasName and precipitateColor are null when not applicable.
 *
 * EXTRA FIELDS (beyond the core schema)
 *  - reactantRatios : moles consumed per reaction as written (0 = catalyst).
 *  - catalysts      : ids that must be present but are not used up.
 *  - requiresFlame  : true if temperature alone must not trigger the reaction.
 *
 * To turn an enthalpy into a temperature change:
 *   extent_mol = min(moles[id] / reactantRatios[id])   // skip ratios of 0
 *   q_J        = -enthalpy_kJ_mol * 1000 * extent_mol
 *   deltaT_C   = q_J / (mass_g * 4.18)                 // dilute aqueous mixtures
 */
window.REACTIONS = [
  // ---------------- 1. Acid-base neutralization ----------------
  {
    id: "neutralization_hcl_naoh",
    reactants: ["HCl", "NaOH"],
    reactantRatios: { HCl: 1, NaOH: 1 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -57.1,
    equation: "HCl(aq) + NaOH(aq) -> NaCl(aq) + H2O(l)",
    rate: "instant",
    products: [
      { id: "NaCl", ratio: 1 },
      { id: "H2O", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#E8F4FA", // colourless
      bubbles: false,
      gasName: null,
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: false,
      warningText: "Exothermic: the solution warms up. HCl and NaOH are corrosive, so wear eye protection."
    }
  },

  // ---------------- 2. Acid + carbonate ----------------
  {
    id: "acid_hydrogencarbonate_hcl_nahco3",
    reactants: ["HCl", "NaHCO3"],
    reactantRatios: { HCl: 1, NaHCO3: 1 },
    minTemp_C: 0,
    enthalpy_kJ_mol: 31.4, // endothermic: the mixture cools
    equation: "HCl(aq) + NaHCO3(s) -> NaCl(aq) + H2O(l) + CO2(g)",
    rate: "instant",
    products: [
      { id: "NaCl", ratio: 1 },
      { id: "H2O", ratio: 1 },
      { id: "CO2", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#EEF6F8",
      bubbles: true,
      gasName: "Carbon dioxide (CO2)",
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: false,
      warningText: "Vigorous fizzing can spray acid. Add the solid slowly and never seal the container."
    }
  },
  {
    id: "acid_carbonate_hcl_caco3",
    reactants: ["HCl", "CaCO3"],
    reactantRatios: { HCl: 2, CaCO3: 1 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -15.2, // slightly exothermic
    equation: "CaCO3(s) + 2HCl(aq) -> CaCl2(aq) + H2O(l) + CO2(g)",
    rate: "fast",
    products: [
      { id: "CaCl2", ratio: 1 },
      { id: "H2O", ratio: 1 },
      { id: "CO2", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#EDEDE6",
      bubbles: true,
      gasName: "Carbon dioxide (CO2)",
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: false,
      warningText: "Gas is released. Use an open or vented vessel and wear eye protection."
    }
  },

  // ---------------- 3. Precipitation ----------------
  {
    id: "precipitation_agno3_nacl",
    reactants: ["AgNO3", "NaCl"],
    reactantRatios: { AgNO3: 1, NaCl: 1 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -65.5,
    equation: "AgNO3(aq) + NaCl(aq) -> AgCl(s) + NaNO3(aq)",
    rate: "instant",
    products: [
      { id: "AgCl", ratio: 1 },
      { id: "NaNO3", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#F2F2F2",
      bubbles: false,
      gasName: null,
      precipitate: true,
      precipitateColor: "#FFFFFF", // white, darkens to grey-purple in light
      smoke: false,
      explosionRisk: false,
      warningText: "Silver nitrate is corrosive and stains skin. Wear gloves and eye protection."
    }
  },
  {
    id: "precipitation_pbno32_ki",
    reactants: ["Pb(NO3)2", "KI"],
    reactantRatios: { "Pb(NO3)2": 1, KI: 2 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -63.4,
    equation: "Pb(NO3)2(aq) + 2KI(aq) -> PbI2(s) + 2KNO3(aq)",
    rate: "instant",
    products: [
      { id: "PbI2", ratio: 1 },
      { id: "KNO3", ratio: 2 }
    ],
    visualEffects: {
      colorHex: "#FFE135",
      bubbles: false,
      gasName: null,
      precipitate: true,
      precipitateColor: "#FFD700", // bright yellow
      smoke: false,
      explosionRisk: false,
      warningText: "TOXIC: lead compounds. Wear gloves, do not pour down the sink, collect as hazardous waste."
    }
  },
  {
    id: "precipitation_cuso4_naoh",
    reactants: ["CuSO4", "NaOH"],
    reactantRatios: { CuSO4: 1, NaOH: 2 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -54.6,
    equation: "CuSO4(aq) + 2NaOH(aq) -> Cu(OH)2(s) + Na2SO4(aq)",
    rate: "instant",
    products: [
      { id: "Cu(OH)2", ratio: 1 },
      { id: "Na2SO4", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#5DADE2",
      bubbles: false,
      gasName: null,
      precipitate: true,
      precipitateColor: "#3A9BD9", // pale blue gelatinous solid
      smoke: false,
      explosionRisk: false,
      warningText: "NaOH is corrosive and copper compounds are harmful to aquatic life."
    }
  },

  // ---------------- 4. Single displacement ----------------
  {
    id: "displacement_zn_hcl",
    reactants: ["Zn", "HCl"],
    reactantRatios: { Zn: 1, HCl: 2 },
    minTemp_C: 0,
    enthalpy_kJ_mol: -153.9,
    equation: "Zn(s) + 2HCl(aq) -> ZnCl2(aq) + H2(g)",
    rate: "fast",
    products: [
      { id: "ZnCl2", ratio: 1 },
      { id: "H2", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#C8CCD0", // grey metal in colourless solution
      bubbles: true,
      gasName: "Hydrogen (H2)",
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: true,
      warningText: "Hydrogen is highly flammable and explosive when mixed with air. Keep flames away and ventilate."
    }
  },

  // ---------------- 5. Thermal decomposition ----------------
  {
    id: "thermal_decomposition_nahco3",
    reactants: ["NaHCO3"],
    reactantRatios: { NaHCO3: 2 },
    minTemp_C: 80, // slow near this point, much faster above 100 C
    enthalpy_kJ_mol: 135.6, // per 2 mol NaHCO3
    equation: "2NaHCO3(s) -> Na2CO3(s) + H2O(g) + CO2(g)",
    rate: "slow",
    products: [
      { id: "Na2CO3", ratio: 1 },
      { id: "H2O", ratio: 1 },
      { id: "CO2", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#FAFAFA", // white powder stays white
      bubbles: true,
      gasName: "Carbon dioxide (CO2) and water vapour",
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: false,
      warningText: "Hot glassware. Heat in an open tube, angled away from people."
    }
  },

  // ---------------- Catalytic decomposition ----------------
  {
    id: "catalytic_decomposition_h2o2_ki",
    reactants: ["H2O2", "KI"],
    reactantRatios: { H2O2: 2, KI: 0 }, // KI is not consumed overall
    catalysts: ["KI"],
    minTemp_C: 0,
    enthalpy_kJ_mol: -189.3, // per 2 mol H2O2
    equation: "2H2O2(aq) --(KI catalyst)--> 2H2O(l) + O2(g)",
    rate: "fast",
    products: [
      { id: "H2O", ratio: 2 },
      { id: "O2", ratio: 1 }
    ],
    visualEffects: {
      colorHex: "#D9A441", // amber-brown from a little iodine
      bubbles: true,
      gasName: "Oxygen (O2)",
      precipitate: false,
      precipitateColor: null,
      smoke: false, // the visible "steam" at high concentration is not modelled
      explosionRisk: false,
      warningText: "Releases heat and oxygen. Use dilute H2O2 (about 3-6%), an open vessel and eye protection."
    }
  },

  // ---------------- 6. Flammable vapour ignition ----------------
  {
    id: "ignition_ethanol_vapour",
    reactants: ["C2H5OH"], // oxygen comes from the surrounding air
    reactantRatios: { C2H5OH: 1 },
    // Simulation trigger at the boiling point (about 78 C). Real ethanol
    // vapour can be ignited by a flame from about 13 C (its flash point).
    minTemp_C: 78,
    requiresFlame: true,
    enthalpy_kJ_mol: -1277.6, // ethanol vapour burning to CO2 and water vapour
    equation: "C2H5OH(g) + 3O2(g) -> 2CO2(g) + 3H2O(g)",
    rate: "instant",
    products: [
      { id: "CO2", ratio: 2 },
      { id: "H2O", ratio: 3 }
    ],
    visualEffects: {
      colorHex: "#4A7DFF", // faint blue flame, hard to see in bright light
      bubbles: false,
      gasName: "Carbon dioxide (CO2) and water vapour",
      precipitate: false,
      precipitateColor: null,
      smoke: false,
      explosionRisk: true,
      warningText: "DANGER: flammable vapour. Never heat ethanol over a Bunsen burner or any open flame. Use a hot water bath with all flames out."
    }
  }
];
