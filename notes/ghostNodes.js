import { createRequire } from "module";

// @tryghost/kg-default-nodes' ESM build uses named imports from lexical, which Node can't resolve because lexical
// ships CommonJS that picks its dev/prod build at runtime. Load the CommonJS build instead, which shares the same
// lexical instance as the rest of these scripts.
const require = createRequire(import.meta.url);
const { DEFAULT_NODES, $createHtmlNode } = require("@tryghost/kg-default-nodes");

export { DEFAULT_NODES, $createHtmlNode };
