import test from "node:test";
import assert from "node:assert/strict";
import { MOBILE_SCRIPT, MOBILE_CSS } from "../worker/modules/mobile-client.js";

test("phone menu: one scrolling drawer, foldable groups, a tab finder, a quiet tool row and a plain Sign out", () => {
  assert.doesNotThrow(() => new Function(MOBILE_SCRIPT));
  assert.match(MOBILE_SCRIPT, /function drawer\(aside\)/);
  assert.match(MOBILE_SCRIPT, /placeholder:"Find a tab"/);
  assert.match(MOBILE_SCRIPT, /class:"mwtool"/);
  assert.doesNotMatch(MOBILE_SCRIPT, /class:"btn outline" \}\); b\.textContent = label/, "the tools are no longer large outline buttons");
  assert.match(MOBILE_CSS, /html\[data-mw\] \.shell>aside nav\{overflow:visible!important/);
  assert.match(MOBILE_CSS, /html\[data-mw\] #mwmore\{display:grid;grid-template-columns:repeat\(3,1fr\)/);
  assert.match(MOBILE_CSS, /form\.mwout \.btn\{width:100%;min-height:44px;background:none!important/);
  assert.match(MOBILE_CSS, /#mwnav,#mwmore,#mwfind,/, "the finder is hidden outside the phone layout");
});
