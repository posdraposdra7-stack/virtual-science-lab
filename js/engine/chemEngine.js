/* 
 * js/engine/chemEngine.js
 * ---------------------------------------------------------
 * 2D Virtual Chemistry Lab - Chemistry Simulation Engine
 *
 * Features:
 * - Vessel and chemical management
 * - Mass and volume calculations
 * - Temperature and heater simulation
 * - Evaporation and concentration changes
 * - Reaction matching and reaction processing
 * - Enthalpy calculations
 * - Gas, precipitate, smoke and explosion visual flags
 * - Mole and molarity metrics
 *
 * Dependencies:
 *   window.CHEMICALS
 *   window.REACTIONS
 *
 * Offline-friendly: No external libraries or bundler required.
 */

(function (window) {
    "use strict";

    // -----------------------------------------------------
    // Configuration
    // -----------------------------------------------------

    const CONFIG = {
        DEFAULT_CAPACITY_ML: 500,
        DEFAULT_TEMPERATURE_C: 25,

        HEATER_RATE_C_PER_SECOND: 2.5,
        COOLING_RATE: 0.015,

        STIRRING_RATE_MULTIPLIER: 1.5,

        WATER_BOILING_POINT: 100,
        ETHANOL_BOILING_POINT: 78.37,

        GAS_DECAY_RATE: 0.5,
        SMOKE_DECAY_RATE: 0.15,

        MIN_MASS_G: 0.000001,

        GAS_VISUAL_THRESHOLD: 0.01,
        PRECIPITATE_VISUAL_THRESHOLD: 0.001,

        MAX_SIMULATION_STEP: 1,
        MAX_TEMPERATURE_C: 2000,
        MIN_TEMPERATURE_C: -273.15,

        DEFAULT_LIQUID_DENSITY: 1,
        DEFAULT_SOLID_DENSITY: 2
    };

    // -----------------------------------------------------
    // Utility functions
    // -----------------------------------------------------

    function getChemicals() {
        return Array.isArray(window.CHEMICALS)
            ? window.CHEMICALS
            : [];
    }

    function getReactions() {
        return Array.isArray(window.REACTIONS)
            ? window.REACTIONS
            : [];
    }

    function getChemical(chemId) {
        return getChemicals().find(function (chemical) {
            return chemical.id === chemId;
        }) || null;
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function toNumber(value, fallback) {
        const number = Number(value);

        return Number.isFinite(number)
            ? number
            : fallback;
    }

    function normalizeState(state) {
        return String(state || "").toLowerCase();
    }

    function isLiquid(chemical) {
        const state = normalizeState(chemical.state);

        return (
            state === "liquid" ||
            state === "aqueous" ||
            state === "solution"
        );
    }

    function isGas(chemical) {
        return normalizeState(chemical.state) === "gas";
    }

    function isSolid(chemical) {
        const state = normalizeState(chemical.state);

        return state === "solid" ||
            state === "powder";
    }

    // -----------------------------------------------------
    // Chemical properties
    // -----------------------------------------------------

    function getMolarMass(chemical) {
        if (!chemical) return 0;

        const value = toNumber(
            chemical.molarMass ||
            chemical.molar_mass ||
            chemical.molecularWeight,
            0
        );

        if (value > 0) return value;

        // Attempt to read molar mass from common alternative
        // property names.
        return toNumber(chemical.molarMassG, 0);
    }

    function getDensity(chemical) {
        if (!chemical) return CONFIG.DEFAULT_LIQUID_DENSITY;

        const density = toNumber(
            chemical.density,
            0
        );

        if (density > 0) return density;

        if (isSolid(chemical)) {
            return CONFIG.DEFAULT_SOLID_DENSITY;
        }

        return CONFIG.DEFAULT_LIQUID_DENSITY;
    }

    function getSpecificHeat(chemical) {
        if (!chemical) return 4.18;

        return Math.max(
            0.01,
            toNumber(
                chemical.specificHeat ||
                chemical.specificHeatCapacity,
                isLiquid(chemical) ? 4.18 : 0.8
            )
        );
    }

    function getBoilingPoint(chemical) {
        if (!chemical) return Infinity;

        const name = String(
            chemical.name || ""
        ).toLowerCase();

        const formula = String(
            chemical.formula || ""
        ).toLowerCase();

        if (
            name === "water" ||
            formula === "h2o"
        ) {
            return CONFIG.WATER_BOILING_POINT;
        }

        if (
            name === "ethanol" ||
            formula === "c2h6o" ||
            formula === "c2h5oh"
        ) {
            return CONFIG.ETHANOL_BOILING_POINT;
        }

        return toNumber(
            chemical.boilingPoint_C ||
            chemical.boilingPoint,
            Infinity
        );
    }

    // -----------------------------------------------------
    // Vessel creation
    // -----------------------------------------------------

    function createVessel(capacityMl) {
        const capacity = Math.max(
            1,
            toNumber(
                capacityMl,
                CONFIG.DEFAULT_CAPACITY_ML
            )
        );

        return {
            capacityMl: capacity,

            temperatureC: CONFIG.DEFAULT_TEMPERATURE_C,

            contents: [],

            precipitateMassG: 0,

            gasBubbling: false,

            smokeLevel: 0,

            explosionWarning: false,

            reactionLog: [],

            // Internal simulation properties.
            _gasAmountMol: 0,

            _elapsedSeconds: 0,

            _reactionCooldown: {},

            _lastReactionTime: {},

            _mixingLevel: 0,

            _evaporatedMassG: 0,

            _totalReactionHeatKJ: 0,

            _lastSimulationTime: 0
        };
    }

    // -----------------------------------------------------
    // Substance management
    // -----------------------------------------------------

    function addSubstance(vessel, chemId, massG) {
        if (!vessel || !Array.isArray(vessel.contents)) {
            return false;
        }

        const chemical = getChemical(chemId);

        if (!chemical) {
            console.warn(
                "[ChemEngine] Unknown chemical:",
                chemId
            );

            return false;
        }

        const mass = toNumber(massG, 0);

        if (mass <= 0) {
            console.warn(
                "[ChemEngine] Mass must be positive."
            );

            return false;
        }

        const density = getDensity(chemical);

        // Volume = mass / density.
        // Density is assumed to be expressed in g/mL.
        const volumeMl = mass / density;

        const existing = vessel.contents.find(function (item) {
            return item.chemId === chemId;
        });

        if (existing) {
            existing.massG += mass;
            existing.volumeMl += volumeMl;
        } else {
            vessel.contents.push({
                chemId: chemId,
                massG: mass,
                volumeMl: volumeMl
            });
        }

        return true;
    }

    // -----------------------------------------------------
    // Reaction matching
    // -----------------------------------------------------

    function getReactantId(reactant) {
        if (typeof reactant === "string") {
            return reactant;
        }

        if (!reactant || typeof reactant !== "object") {
            return null;
        }

        return (
            reactant.chemId ||
            reactant.id ||
            reactant.chemicalId ||
            reactant.chemical ||
            null
        );
    }

    function getReactantCoefficient(reactant) {
        if (typeof reactant === "string") {
            return 1;
        }

        return Math.max(
            0.000001,
            toNumber(
                reactant.coefficient ||
                reactant.coeff ||
                reactant.moles,
                1
            )
        );
    }

    function getReactionReactants(reaction) {
        if (!reaction) return [];

        return (
            reaction.reactants ||
            reaction.reactant ||
            []
        );
    }

    function getReactionProducts(reaction) {
        if (!reaction) return [];

        return (
            reaction.products ||
            reaction.product ||
            []
        );
    }

    function getAvailableMoles(vessel, chemId) {
        const chemical = getChemical(chemId);

        if (!chemical) return 0;

        const molarMass = getMolarMass(chemical);

        if (molarMass <= 0) return 0;

        const content = vessel.contents.find(function (item) {
            return item.chemId === chemId;
        });

        if (!content) return 0;

        return content.massG / molarMass;
    }

    function hasReactants(vessel, reaction) {
        const reactants = getReactionReactants(reaction);

        if (!Array.isArray(reactants) || reactants.length === 0) {
            return false;
        }

        return reactants.every(function (reactant) {
            const chemId = getReactantId(reactant);

            if (!chemId) return false;

            const coefficient = getReactantCoefficient(reactant);

            return getAvailableMoles(vessel, chemId) >= coefficient;
        });
    }

    function reactionTemperatureAllowed(vessel, reaction) {
        const minTemp = toNumber(
            reaction.minTemp_C,
            -Infinity
        );

        return vessel.temperatureC >= minTemp;
    }

    function findApplicableReactions(vessel) {
        return getReactions().filter(function (reaction) {
            return (
                hasReactants(vessel, reaction) &&
                reactionTemperatureAllowed(vessel, reaction)
            );
        });
    }

    // -----------------------------------------------------
    // Reaction processing
    // -----------------------------------------------------

    function consumeReactant(vessel, reactant, reactionAmount) {
        const chemId = getReactantId(reactant);

        if (!chemId) return 0;

        const chemical = getChemical(chemId);

        if (!chemical) return 0;

        const molarMass = getMolarMass(chemical);

        if (molarMass <= 0) return 0;

        const coefficient = getReactantCoefficient(reactant);

        const consumedMoles = coefficient * reactionAmount;

        const consumedMass = consumedMoles * molarMass;

        const content = vessel.contents.find(function (item) {
            return item.chemId === chemId;
        });

        if (!content) return 0;

        const actualMass = Math.min(
            content.massG,
            consumedMass
        );

        const actualVolume = content.massG > 0
            ? content.volumeMl * actualMass / content.massG
            : 0;

        content.massG -= actualMass;
        content.volumeMl -= actualVolume;

        if (content.massG < CONFIG.MIN_MASS_G) {
            vessel.contents = vessel.contents.filter(function (item) {
                return item !== content;
            });
        }

        return actualMass;
    }

    function produceProduct(vessel, product, reactionAmount) {
        const chemId = getReactantId(product);

        if (!chemId) return;

        const chemical = getChemical(chemId);

        if (!chemical) return;

        const coefficient = getReactantCoefficient(product);

        const molarMass = getMolarMass(chemical);

        if (molarMass <= 0) return;

        const producedMoles = coefficient * reactionAmount;

        const producedMass = producedMoles * molarMass;

        if (isGas(chemical)) {
            vessel._gasAmountMol += producedMoles;
            vessel.gasBubbling = true;
            return;
        }

        if (chemical.precipitate === true ||
            product.precipitate === true) {

            vessel.precipitateMassG += producedMass;
            return;
        }

        addSubstance(
            vessel,
            chemId,
            producedMass
        );
    }

    function calculateReactionAmount(vessel, reaction) {
        const reactants = getReactionReactants(reaction);

        let maximumAmount = Infinity;

        reactants.forEach(function (reactant) {
            const chemId = getReactantId(reactant);

            const coefficient = getReactantCoefficient(reactant);

            const available = getAvailableMoles(
                vessel,
                chemId
            );

            maximumAmount = Math.min(
                maximumAmount,
                available / coefficient
            );
        });

        return maximumAmount;
    }

    function applyReactionHeat(vessel, reaction, reactionAmount) {
        const enthalpy = toNumber(
            reaction.enthalpy_kJ_mol,
            0
        );

        if (enthalpy === 0 || reactionAmount <= 0) {
            return;
        }

        // Positive enthalpy = endothermic.
        // Negative enthalpy = exothermic.
        const heatKJ = -enthalpy * reactionAmount;

        let totalHeatCapacity = 0;

        vessel.contents.forEach(function (item) {
            const chemical = getChemical(item.chemId);

            if (!chemical) return;

            totalHeatCapacity += (
                item.massG *
                getSpecificHeat(chemical)
            );
        });

        if (totalHeatCapacity <= 0) {
            totalHeatCapacity = 1;
        }

        // Specific heat is J/(g*C).
        const deltaTemperature = (
            heatKJ * 1000
        ) / totalHeatCapacity;

        vessel.temperatureC += deltaTemperature;

        vessel._totalReactionHeatKJ += heatKJ;
    }

    function applyVisualEffects(vessel, reaction) {
        if (reaction.gasBubbling === true ||
            reaction.gas === true ||
            reaction.producesGas === true) {

            vessel.gasBubbling = true;
        }

        if (reaction.precipitate === true ||
            reaction.producesPrecipitate === true) {

            vessel.precipitateMassG += toNumber(
                reaction.precipitateMassG,
                0.1
            );
        }

        if (reaction.smoke === true ||
            reaction.producesSmoke === true) {

            vessel.smokeLevel = Math.max(
                vessel.smokeLevel,
                toNumber(reaction.smokeLevel, 0.5)
            );
        }

        if (
            reaction.explosionRisk === true ||
            reaction.explosionWarning === true
        ) {
            vessel.explosionWarning = true;
        }
    }

    function logReaction(vessel, reaction, amount) {
        const entry = {
            timeSeconds: vessel._elapsedSeconds,

            reactionId: reaction.id || "unknown",

            name: reaction.name || "Chemical reaction",

            description: reaction.description || "",

            reactionAmountMol: amount,

            temperatureC: Number(
                vessel.temperatureC.toFixed(2)
            ),

            timestamp: Date.now()
        };

        vessel.reactionLog.push(entry);

        // Avoid unlimited log growth.
        if (vessel.reactionLog.length > 200) {
            vessel.reactionLog.shift();
        }
    }

    function executeReaction(vessel, reaction) {
        if (!hasReactants(vessel, reaction)) {
            return false;
        }

        const amount = calculateReactionAmount(
            vessel,
            reaction
        );

        if (!Number.isFinite(amount) || amount <= 0) {
            return false;
        }

        const reactants = getReactionReactants(reaction);

        const products = getReactionProducts(reaction);

        // Consume reactants.
        reactants.forEach(function (reactant) {
            consumeReactant(
                vessel,
                reactant,
                amount
            );
        });

        // Generate products.
        products.forEach(function (product) {
            produceProduct(
                vessel,
                product,
                amount
            );
        });

        // Apply energy changes.
        applyReactionHeat(
            vessel,
            reaction,
            amount
        );

        // Update visual simulation flags.
        applyVisualEffects(
            vessel,
            reaction
        );

        logReaction(
            vessel,
            reaction,
            amount
        );

        return true;
    }

    // -----------------------------------------------------
    // Heating and cooling
    // -----------------------------------------------------

    function updateTemperature(
        vessel,
        dtSeconds,
        heaterOn
    ) {
        if (heaterOn) {
            vessel.temperatureC += (
                CONFIG.HEATER_RATE_C_PER_SECOND *
                dtSeconds
            );
        } else {
            // Gradual cooling towards room temperature.
            const difference =
                CONFIG.DEFAULT_TEMPERATURE_C -
                vessel.temperatureC;

            vessel.temperatureC += (
                difference *
                CONFIG.COOLING_RATE *
                dtSeconds
            );
        }

        vessel.temperatureC = clamp(
            vessel.temperatureC,
            CONFIG.MIN_TEMPERATURE_C,
            CONFIG.MAX_TEMPERATURE_C
        );
    }

    // -----------------------------------------------------
    // Evaporation
    // -----------------------------------------------------

    function calculateEvaporationRate(
        chemical,
        temperatureC
    ) {
        const boilingPoint = getBoilingPoint(chemical);

        if (!Number.isFinite(boilingPoint)) {
            return 0;
        }

        if (temperatureC <= boilingPoint) {
            return 0;
        }

        // Evaporation increases above boiling point.
        const excessTemperature = (
            temperatureC - boilingPoint
        );

        return Math.min(
            0.1,
            0.002 + excessTemperature * 0.001
        );
    }

    function updateEvaporation(vessel, dtSeconds) {
        vessel.contents.forEach(function (item) {
            const chemical = getChemical(item.chemId);

            if (!chemical || !isLiquid(chemical)) {
                return;
            }

            const evaporationRate = calculateEvaporationRate(
                chemical,
                vessel.temperatureC
            );

            if (evaporationRate <= 0) {
                return;
            }

            const evaporatedMass = Math.min(
                item.massG,
                item.massG * evaporationRate * dtSeconds
            );

            if (evaporatedMass <= 0) return;

            const originalMass = item.massG;

            const volumeReduction = (
                item.volumeMl *
                evaporatedMass /
                originalMass
            );

            item.massG -= evaporatedMass;
            item.volumeMl -= volumeReduction;

            vessel._evaporatedMassG += evaporatedMass;
        });

        // Remove fully evaporated chemicals.
        vessel.contents = vessel.contents.filter(function (item) {
            return item.massG >= CONFIG.MIN_MASS_G;
        });
    }

    // -----------------------------------------------------
    // Visual effects
    // -----------------------------------------------------

    function updateVisualEffects(vessel, dtSeconds) {
        // Gas bubbling gradually disappears when no new
        // gas is produced.
        if (vessel._gasAmountMol > 0) {
            vessel._gasAmountMol = Math.max(
                0,
                vessel._gasAmountMol -
                CONFIG.GAS_DECAY_RATE * dtSeconds * 0.001
            );

            vessel.gasBubbling =
                vessel._gasAmountMol >
                CONFIG.GAS_VISUAL_THRESHOLD;
        } else {
            vessel.gasBubbling = false;
        }

        // Smoke gradually dissipates.
        vessel.smokeLevel = Math.max(
            0,
            vessel.smokeLevel -
            CONFIG.SMOKE_DECAY_RATE * dtSeconds
        );

        vessel.smokeLevel = clamp(
            vessel.smokeLevel,
            0,
            1
        );

        // Explosion warning is a visual safety indicator.
        // It is not an actual explosion simulation.
    }

    // -----------------------------------------------------
    // Mixing
    // -----------------------------------------------------

    function updateMixing(vessel, dtSeconds, stirrerOn) {
        if (stirrerOn) {
            vessel._mixingLevel = Math.min(
                1,
                vessel._mixingLevel + dtSeconds * 2
            );
        } else {
            vessel._mixingLevel = Math.max(
                0,
                vessel._mixingLevel - dtSeconds * 0.5
            );
        }
    }

    // -----------------------------------------------------
    // Main simulation loop
    // -----------------------------------------------------

    function stepSimulation(
        vessel,
        dtSeconds,
        speedMultiplier,
        heaterOn,
        stirrerOn
    ) {
        if (!vessel || !Array.isArray(vessel.contents)) {
            return null;
        }

        const allowedSpeeds = [1, 2, 5];

        let speed = toNumber(speedMultiplier, 1);

        if (!allowedSpeeds.includes(speed)) {
            speed = 1;
        }

        let dt = Math.max(
            0,
            toNumber(dtSeconds, 0)
        );

        dt *= speed;

        // Limit individual calculation steps to improve
        // numerical stability.
        let remainingTime = dt;

        while (remainingTime > 0) {
            const step = Math.min(
                remainingTime,
                CONFIG.MAX_SIMULATION_STEP
            );

            vessel._elapsedSeconds += step;

            // 1. Update temperature.
            updateTemperature(
                vessel,
                step,
                heaterOn === true
            );

            // 2. Update mixing efficiency.
            updateMixing(
                vessel,
                step,
                stirrerOn === true
            );

            // 3. Evaporate volatile liquids.
            updateEvaporation(
                vessel,
                step
            );

            // 4. Process applicable reactions.
            const applicableReactions =
                findApplicableReactions(vessel);

            applicableReactions.forEach(function (reaction) {
                const reactionId = reaction.id || reaction.name;

                const cooldown = toNumber(
                    reaction.cooldownSeconds,
                    0
                );

                const lastTime =
                    vessel._lastReactionTime[reactionId] || -Infinity;

                if (
                    vessel._elapsedSeconds - lastTime < cooldown
                ) {
                    return;
                }

                // Stirring increases reaction speed by
                // allowing more effective contact.
                const mixingBonus =
                    stirrerOn === true
                        ? CONFIG.STIRRING_RATE_MULTIPLIER
                        : 1;

                const reactionRate = Math.max(
                    0,
                    toNumber(reaction.rate, 1)
                );

                const reactionProbability = Math.min(
                    1,
                    reactionRate *
                    mixingBonus *
                    step
                );

                // Reactions with rate >= 1 execute immediately.
                // Slower reactions accumulate time-dependent
                // probability through the simulation steps.
                if (Math.random() > reactionProbability) {
                    return;
                }

                if (executeReaction(vessel, reaction)) {
                    vessel._lastReactionTime[reactionId] =
                        vessel._elapsedSeconds;
                }
            });

            // 5. Update visual effects.
            updateVisualEffects(
                vessel,
                step
            );

            remainingTime -= step;
        }

        // Prevent invalid negative values.
        vessel.temperatureC = clamp(
            vessel.temperatureC,
            CONFIG.MIN_TEMPERATURE_C,
            CONFIG.MAX_TEMPERATURE_C
        );

        vessel.precipitateMassG = Math.max(
            0,
            vessel.precipitateMassG
        );

        vessel.smokeLevel = clamp(
            vessel.smokeLevel,
            0,
            1
        );

        return vessel;
    }

    // -----------------------------------------------------
    // Metrics: moles, volume and molarity
    // -----------------------------------------------------

    function getMetrics(vessel) {
        if (!vessel || !Array.isArray(vessel.contents)) {
            return null;
        }

        let totalMassG = 0;
        let totalVolumeMl = 0;
        let totalMoles = 0;

        const chemicals = [];

        vessel.contents.forEach(function (item) {
            const chemical = getChemical(item.chemId);

            if (!chemical) return;

            const mass = Math.max(
                0,
                toNumber(item.massG, 0)
            );

            const volume = Math.max(
                0,
                toNumber(item.volumeMl, 0)
            );

            const molarMass = getMolarMass(chemical);

            const moles = molarMass > 0
                ? mass / molarMass
                : 0;

            // Convert mL into L.
            const volumeL = volume / 1000;

            const molarity = volumeL > 0
                ? moles / volumeL
                : 0;

            totalMassG += mass;
            totalVolumeMl += volume;
            totalMoles += moles;

            chemicals.push({
                chemId: item.chemId,

                name: chemical.name || item.chemId,

                formula: chemical.formula || "",

                state: chemical.state || "",

                massG: mass,

                volumeMl: volume,

                moles: moles,

                molarity: molarity,

                molarMassGPerMol: molarMass
            });
        });

        // Approximate total solution volume in liters.
        const totalVolumeL = totalVolumeMl / 1000;

        return {
            temperatureC: vessel.temperatureC,

            capacityMl: vessel.capacityMl,

            totalMassG: totalMassG,

            totalVolumeMl: totalVolumeMl,

            totalMoles: totalMoles,

            totalMolarity: totalVolumeL > 0
                ? totalMoles / totalVolumeL
                : 0,

            precipitateMassG: vessel.precipitateMassG,

            gasAmountMol: vessel._gasAmountMol,

            smokeLevel: vessel.smokeLevel,

            gasBubbling: vessel.gasBubbling,

            explosionWarning: vessel.explosionWarning,

            chemicals: chemicals,

            evaporatedMassG: vessel._evaporatedMassG,

            reactionCount: vessel.reactionLog.length,

            reactionLog: vessel.reactionLog.slice()
        };
    }

    // -----------------------------------------------------
    // Additional helper methods
    // -----------------------------------------------------

    function clearVessel(vessel) {
        if (!vessel) return false;

        vessel.contents = [];

        vessel.precipitateMassG = 0;

        vessel.gasBubbling = false;

        vessel._gasAmountMol = 0;

        vessel.smokeLevel = 0;

        vessel.explosionWarning = false;

        vessel.reactionLog = [];

        vessel._reactionCooldown = {};

        vessel._lastReactionTime = {};

        vessel._evaporatedMassG = 0;

        vessel._totalReactionHeatKJ = 0;

        return true;
    }

    function resetTemperature(vessel) {
        if (!vessel) return false;

        vessel.temperatureC = CONFIG.DEFAULT_TEMPERATURE_C;

        return true;
    }

    function getChemicalInfo(chemId) {
        return getChemical(chemId);
    }

    function getTotalVolume(vessel) {
        if (!vessel || !Array.isArray(vessel.contents)) {
            return 0;
        }

        return vessel.contents.reduce(function (total, item) {
            return total + Math.max(
                0,
                toNumber(item.volumeMl, 0)
            );
        }, 0);
    }

    function isVesselOverCapacity(vessel) {
        return getTotalVolume(vessel) > vessel.capacityMl;
    }

    // -----------------------------------------------------
    // Public API
    // -----------------------------------------------------

    window.ChemEngine = {

        createVessel: createVessel,

        addSubstance: addSubstance,

        stepSimulation: stepSimulation,

        getMetrics: getMetrics,

        getChemicalInfo: getChemicalInfo,

        getTotalVolume: getTotalVolume,

        isVesselOverCapacity: isVesselOverCapacity,

        clearVessel: clearVessel,

        resetTemperature: resetTemperature,

        findApplicableReactions: findApplicableReactions,

        CONFIG: CONFIG
    };

})(window);
