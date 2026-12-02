---
name: LiteraSift public site
description: A stack of brass test sieves on graphite; each tier is a stage of the weekly literature loop.
colors:
  ground: "#1c1b19"
  ground-raised: "#25241f"
  seam: "#34322b"
  wire: "#9a9384"
  ink: "#f1ede3"
  ink-muted: "#c3bcac"
  ink-faint: "#9d968a"
  brass: "#b98b3e"
  brass-highlight: "#ecc77d"
  brass-shadow: "#6e5020"
  plate: "#efe9db"
  plate-ink: "#24221d"
  plate-ink-muted: "#5a5141"
  field: "#fbf8f1"
  field-stroke: "#8a7f68"
  signal-amber: "#f0b429"
  signal-amber-hover: "#ffc94d"
  alert: "#ffb4a6"
  alert-ground: "#3b1f1a"
  good: "#b4e3b0"
  good-ground: "#1f3320"
typography:
  display:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "clamp(46px, 6.6vw, 96px)"
    fontWeight: 700
    lineHeight: 0.88
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "clamp(28px, 3vw, 40px)"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.01em"
  title:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.12em"
  figure:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1
    fontFeature: "tnum"
  body:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  body-lead:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.14em"
  action:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.12em"
rounded:
  plate: "2px"
  tier: "4px"
  dot: "50%"
spacing:
  page-margin: "clamp(20px, 5vw, 72px)"
  tier-inset: "clamp(16px, 2.4vw, 28px)"
  bed-gap: "clamp(20px, 4vw, 56px)"
  field-gap: "14px"
  stack-gap: "16px"
components:
  button-primary:
    backgroundColor: "{colors.signal-amber}"
    textColor: "{colors.plate-ink}"
    typography: "{typography.action}"
    rounded: "{rounded.plate}"
    padding: "0 22px"
    height: "46px"
  button-primary-hover:
    backgroundColor: "{colors.signal-amber-hover}"
    textColor: "{colors.plate-ink}"
  input:
    backgroundColor: "{colors.field}"
    textColor: "{colors.plate-ink}"
    rounded: "{rounded.plate}"
    padding: "10px 12px"
    height: "46px"
  rim-plate:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-ink}"
    typography: "{typography.title}"
    rounded: "{rounded.plate}"
    padding: "7px 12px 6px"
  held-plate:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-ink}"
    rounded: "{rounded.plate}"
    padding: "22px 20px 16px"
  output-tag:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-ink}"
    rounded: "{rounded.plate}"
    padding: "8px 10px"
  message-error:
    backgroundColor: "{colors.alert-ground}"
    textColor: "{colors.alert}"
    rounded: "{rounded.plate}"
    padding: "9px 12px"
  message-ok:
    backgroundColor: "{colors.good-ground}"
    textColor: "{colors.good}"
    rounded: "{rounded.plate}"
    padding: "9px 12px"
---

# Design System: LiteraSift public site

Scope: the public pages served by `server/index.mjs` (sign-in landing, forgot password, reset password, invitation, expired link). The signed-in app in `worker/index.js` keeps its own look and is not part of this system yet; do not apply these tokens there until that is decided.

## Overview

**Creative North Star: "The Test Sieve Stack"**

The public site is a laboratory sieve stack seen in section: a brass lid, numbered tiers of woven wire mesh getting finer as they descend, and a pan at the bottom. Each tier is a real stage of the weekly literature loop, and what it holds back hangs beside it on a paper label plate. One amber drop travels down the stack and lands in the pan. The world is literal and mechanical: machined brass, engraved condensed caps, wire, paper. It is calm and exact rather than glossy.

Density is moderate and vertical. The page reads top to bottom as a single continuous instrument, never as a grid of cards. Brass is structure (rims, lid, dish), paper is information (plates, tags, fields), graphite is the ground everything sits on, and signal amber is reserved for the one thing that matters: the drop and the primary action.

The single-form pages (forgot, reset, invite, expired link) are one tier of the same stack: logo, a brass rim carrying the heading plate, a graphite bed with the form, and a strip of mesh underneath.

**Key Characteristics:**
- Dark graphite ground with brass horizontal bands; no light theme.
- Condensed engraved caps for every heading, plate, label and action; Barlow for running text.
- Woven-mesh SVG texture inside tiers; pitch narrows tier by tier (16, 13, 10, 8).
- Paper-white plates for all labels and data; square-cornered (2px).
- One signal amber, used only for the drop, the primary button, focus and selection.

## Colors

Warm graphite and machined brass, with paper plates and one amber signal.

### Primary
- **Signal Amber** (signal-amber): the logo dot's amber and the only accent. The travelling drop, the primary button, focus rings, text selection, link hover. Lightens to signal-amber-hover on button hover.

### Secondary
- **Spun Brass** (brass, brass-highlight, brass-shadow): the metal of rims, the lid and the pan dish, always rendered as a vertical gradient from highlight down through brass to shadow. Brass-highlight doubles as link color and as the brass half of the headline on graphite (10.7:1).

### Neutral
- **Graphite** (ground): page ground, and the knockout behind tier copy so text never sits on mesh.
- **Raised Graphite** (ground-raised): the bed of the single-form pages.
- **Seam** (seam): 1px side walls of tiers and the footer rule.
- **Wire** (wire): the mesh wire stroke, drawn at 50% opacity.
- **Bone Ink** (ink), **Ash Ink** (ink-muted), **Faint Ink** (ink-faint): text on graphite, for headings, body and footer/sample notes respectively. All pass AA on both grounds.
- **Label Paper** (plate) with **Plate Ink** (plate-ink) and **Plate Ink Muted** (plate-ink-muted): the paper plates and the text engraved on them.
- **Field** (field) with **Field Stroke** (field-stroke): text inputs, a brighter paper inset in the lid or bed.
- **Alert** and **Good** with their grounds: inline form messages only.

### Named Rules
**The One Drop Rule.** Signal amber appears on one moving drop and one primary action per view. Tier dots stay dark (an unlit socket) until the drop sits in them; never light all of them at once.

**The Metal-Only Gradient Rule.** Gradients exist only to render brass (rims, lid, dish). No gradient on graphite, paper or text.

## Typography

**Display Font:** Barlow Condensed 500/700 (with Arial Narrow, sans-serif)
**Body Font:** Barlow 400/500/600 (with system-ui, sans-serif)

Both faces are self-hosted as latin woff2 under `/fonts/`; the CSP forbids external fonts, so add a weight by adding a file there, not a link.

**Character:** Engraved, industrial condensed caps paired with a plain grotesque that keeps long sentences calm.

### Hierarchy
- **Display** (700, clamp 46 to 96px, 0.88): the landing headline only, uppercase, balanced; the second sentence in brass-highlight.
- **Headline** (700, clamp 28 to 40px, 1): tier and pan headings, uppercase.
- **Title** (700, 15px, 0.12em, uppercase): rim plates such as "No. 1 Pull"; the stage name sits in a 500 weight beside the bold number. 19px on single-form pages.
- **Figure** (700, 24px, tabular): counts on held plates; the held total runs at 26px.
- **Body** (400, 16px, 1.55): running text, max 60ch in tiers; the landing lead runs at 17px, max 40ch.
- **Label** (600, 13px, 0.14em, uppercase): form labels; nav anchors use 600 14px at 0.16em; sample stamps 600 12px at 0.14em.
- **Action** (700, 17px, 0.12em, uppercase): buttons.

### Named Rules
**The Engraved Caps Rule.** Anything that names a thing (heading, plate, label, button, nav) is Barlow Condensed in uppercase with positive tracking; anything that explains is Barlow in sentence case. Display alone tracks slightly negative.

**The Tabular Count Rule.** Every number that counts articles or cases uses tabular figures.

## Layout

The landing is one centered column, `min(1240px, 100% - 2 * page-margin)`. The head splits 8:4 (headline left, mechanism sentence right, bottom-aligned). Below it the lid spans the full column and carries the sign-in inline: plate, email, password, button on one row. Tiers stack with no gap between them: rim, then a bed split 7:5 (copy left, held plate right), side walls of seam. The pan closes the stack with a curved brass dish.

Inside a tier, copy sits on a graphite knockout (ground plus a 14px ground spread) so the mesh frames the text instead of running under it.

Responsive: at 900px and below the head, beds and pan stack to one column and the lid form goes two-up with the button full width. At 560px the lid goes single column, the "How it sifts" anchor hides, and the tier output reading wraps under the plate.

Single-form pages center one 480px tier in the viewport with 24px padding; the bed uses a 16px vertical rhythm.

## Elevation & Depth

Depth is physical, not ambient: brass reads as metal through its gradient plus a 1px inner highlight on top and a 1px dark edge below, and rims cast a short tight shadow onto the tier beneath. Paper plates are slightly inset (rim plates) or hung and lifted (held plates, with a punched hole and a -0.6deg tilt). Inputs are pressed in with a soft inner shadow. Nothing floats.

### Shadow Vocabulary
- **Rim** (`inset 0 1px 0 #fff3d055, inset 0 -1px 0 #0006, 0 10px 22px -14px #000`): every brass rim.
- **Hung plate** (`0 14px 26px -18px #000, 0 2px 4px #0005`): held-back label plates.
- **Inset plate** (`inset 0 1px 2px #0003, 0 1px 0 #fff6`): rim plates.
- **Field** (`inset 0 2px 3px #0000001f`): inputs.
- **Button** (`inset 0 -2px 0 #0003, 0 6px 14px -8px #000`): primary button.

### Named Rules
**The Machined Edge Rule.** Brass always carries its top highlight and bottom edge; a flat brass fill is not brass.

## Shapes

Square and machined. Plates, inputs, buttons and messages use a 2px radius; a tier's open ends round at 4px (top of a rim that starts a component, bottom of the closing mesh strip). Dots and the drop are full circles (14px and 16px). The pan dish is the one curve in the system: a shallow bowl drawn in SVG. No pills, no large radii.

## Components

### Buttons
- **Shape:** 2px corners, 46px tall, 22px side padding.
- **Primary:** signal amber with plate ink, action type.
- **Hover / Focus:** hover lightens to signal-amber-hover; active nudges down 1px (0.2s, cubic-bezier(.16,1,.3,1)); focus-visible draws a plate-ink outline inside a 5px amber halo.
- There is one button style. Secondary actions are text links.

### Inputs / Fields
- **Style:** field paper, 1px field-stroke, 2px corners, 46px tall, 500 16px body text, pressed-in shadow.
- **Focus:** 2px plate-ink outline and border.
- **Labels:** label type above the field; plate ink on brass, ink-muted on graphite.

### Rim Plate
Paper plate on a brass rim naming a stage: bold aperture number ("No. 1") followed by the stage name in medium weight. On single-form pages the plate is the page heading.

### Tier
Brass rim (plate, output reading in 600 15px condensed tabular caps, unlit dot) over a mesh bed. The mesh is an SVG tile of over-under wire; finer pitch for later stages.

### Held Plate
A paper label hung on the mesh with a punched hole: a condensed caps heading with its count, then either a three-column run summary or a dashed-rule list of examples, ending in a "Sample week · synthetic data" stamp. Synthetic data shown publicly always carries this stamp.

### Output Tags
Small paper plates in a wrapping row listing what leaves the pan; condensed 600 14px caps.

### Messages
Inline error and success lines inside forms, on their dark tinted grounds with a 1px border of the same family.

### Navigation
Brand lockup left, uppercase condensed anchors right in ink-muted, brightening to ink on hover, no underline.

### Signature motion: the drop
As each tier enters view it shakes once (0.5s horizontal jitter) and the amber drop moves into that tier's dot (1s, cubic-bezier(.16,1,.3,1)); at the pan it lands in the dish. With reduced motion the shake is removed and the drop only fades.

## Do's and Don'ts

### Do:
- **Do** build every new public surface as a tier: brass rim with a rim plate, a graphite or mesh bed, a closing edge.
- **Do** keep amber to the drop and one primary action per view.
- **Do** put information on paper plates and keep copy on graphite knockouts, never directly on mesh.
- **Do** label any sample figure as synthetic on the plate that shows it.
- **Do** keep keyboard focus visible with the amber or plate-ink outline already defined.

### Don't:
- **Don't** use cards, rounded panels or a split hero; the stack is the layout.
- **Don't** use gradients anywhere but brass.
- **Don't** load fonts, scripts or images from other origins; draw with inline SVG and self-hosted fonts.
- **Don't** add a second accent color; alert and good are for form messages only.
