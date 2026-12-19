# CrewSignal Design & Accessibility Specification

CrewSignal targets **WCAG 2.2 AA** across desktop, tablet, and mobile viewports. Layouts remain operable without horizontal scrolling, pointer-only gestures, motion, or color-only cues.

## Responsive Layout Matrix

The crescent and pulse identify CrewSignal on the desktop and web. Night mode pairs a violet sky with pale controls. Light mode uses lavender surfaces and plum text. Both use local Inter fonts. The astronaut and fox appear on Today, outside the reading and chart areas.

| Viewport (CSS px) | Navigation | Indicator columns | Check-in columns |
| :--- | :--- | :--- | :--- |
| 320 to 620 | Bottom bar | 1 | 1 |
| 621 to 900 | Bottom bar | 2 | 1 |
| 901 to 1060 | Compact top bar | 3 | 2 |
| Above 1060 | Top bar | 3 to 4 | 2 |

The save bar stays above the bottom navigation. On screens 490px tall or shorter it follows the form in normal document flow to leave room for entry. Each check-in group has a screen reader legend and a visible heading beside a separate Skip button.

## Orientation and Split-View Support

- **Portrait and landscape**: Routes use fluid CSS Grid/Flexbox containers rather than fixed pixel heights or orientation locks. Header bars wrap or collapse secondary actions gracefully in short landscape viewports.
- **Split-view / resized panes**: Breakpoints key off actual viewport width (and container queries where panels sit inside drawers), so iPad Split View, Android split-screen, and narrow desktop windows degrade cleanly from 1024px down to 320px.

## 400% Zoom and Reflow (WCAG 1.4.10)

- At `1280px` desktop width zoomed to `400%`, the effective layout viewport is `320 CSS px`.
- All pages except genuinely two-dimensional data tables (which live inside labeled horizontal scroll wrappers) reflow to a single column with zero document-level horizontal scrollbar.
- Text uses relative units (`rem`, `em`, line-height multipliers) so browser text scaling up to `200%` never clips labels, truncates controls, or overlaps sibling cards.

## Touch Targets and Spacing (WCAG 2.5.8)

- Every primary interactive control (buttons, nav links, checkboxes, switches, tab triggers, calendar cells, body-system selector buttons, and dismiss/recheck actions) provides a minimum **44 x 44 CSS px** hit target.
- Adjacent targets maintain clear spacing to prevent accidental taps during check-in entry.

## Keyboard Navigation and Focus Preservation

- **Full keyboard operation**: Every check-in flow, workspace switch, baseline review, report preview, backup restore, and modal dialog is operable with `Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, and arrow keys (for tablists via `desktop/src/components/useTabList.ts`).
- **Visible focus rings**: All interactive controls render high-contrast `:focus-visible` outlines using design tokens that survive dark/light themes and forced-colors mode.
- **Focus restoration**: Opening a modal (`ModalDialog.tsx`) moves focus to the dialog container or first control, traps focus inside while open, and returns focus to the triggering element on close. Route changes announce the page heading and preserve predictable focus order.
- **Skip link**: Shells include a keyboard-accessible skip link to jump directly to the main content region.

## Motion and Forced Colors

- **Reduced motion (`prefers-reduced-motion: reduce`)**: Transitions, drawer slides, pulsing states, and 3D Body Explorer camera interpolation disable or snap immediately. Core information updates never depend on animation.
- **Forced colors (`forced-colors: active`)**: Semantic borders, active nav indicators, chart series markers, status badges, and focus rings use system color keywords (`CanvasText`, `Highlight`, `ButtonText`) so states remain distinct under Windows High Contrast themes.
- **Color independence**: Reading status badges (`reading-status.css`), warnings, and guidance notices always pair color with an explicit text label and distinct icon/shape.

## Text and Table Alternatives

### Trend Charts
- Every `TrendChart` provides an accessible summary description and a paired structured HTML data table displaying observation date/mission day, entered value with unit, canonical value, quality flag, and personal reference comparison.
- Table headers use `<th scope="col">` and `<th scope="row">` semantics so screen readers announce units and timestamps accurately.

### Body Explorer
- Both the 3D scene (`BodyModelView.tsx`) and 2D diagram (`BodyDiagram.tsx`) expose an equivalent keyboard-navigable list of body systems and mapped indicators.
- Selecting a system from the list updates the same inspector panel (related metrics, NASA/CSA educational context, and crew-monitoring boundaries) without requiring WebGL, mouse hover, or pointer dragging.
