// Runs any test with Swift Search & Pull switched off, as after a roll-back: node --import ./test/offline.mjs --import ./test/swift-off.mjs --test test/<file>
import { FLAGS } from "../worker/modules/flags.js";
FLAGS.find(f => f.id === "swift_engine").default = false;
