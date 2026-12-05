/**
 * One colour language for the whole app: blue is order, amber is chaos, on the map,
 * in the readout, and in the picture itself. These are the picture's density ramps
 * (stops are [position, [r, g, b]], dark to bright); the renderer blends between
 * them as the system crosses from one regime to another.
 */
export const REGIME_RAMPS = {
  order: [[0, [0, 0, 0]], [0.16, [14, 10, 48]], [0.38, [30, 60, 140]], [0.6, [30, 150, 200]], [0.8, [120, 220, 235]], [1, [235, 255, 255]]],
  edge: [[0, [0, 0, 0]], [0.3, [50, 40, 60]], [0.62, [150, 130, 160]], [0.88, [230, 220, 235]], [1, [255, 252, 255]]],
  // Chaos burns: violet haze, magenta body, orange core, gold-white filaments.
  chaos: [[0, [0, 0, 0]], [0.14, [36, 4, 46]], [0.32, [110, 12, 96]], [0.5, [200, 36, 84]], [0.68, [246, 104, 40]], [0.84, [255, 196, 92]], [1, [255, 252, 232]]]
};

/** Where each regime sits on the blend axis: -1 order, 0 the edge between, +1 chaos. */
export const REGIME_POSITION = { order: -1, edge: 0, escape: 0, chaos: 1 };
