// Runs any test with Swift Search & Pull switched on (its default is off): node --import ./test/offline.mjs --import ./test/swift-on.mjs --test test/<file>
import { FLAGS } from "../worker/modules/flags.js";
FLAGS.find(f => f.id === "swift_engine").default = true;
