# CrewSignal Design & Accessibility Specification

CrewSignal targets **WCAG 2.2 AA** across desktop, tablet, and mobile viewports. Layouts remain operable without horizontal scrolling, pointer-only gestures, motion, or color-only cues.

## Responsive Layout Matrix

| Viewport (CSS px) | Form Factor | Navigation Pattern | Grid / Content Columns | Chart & Explorer Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `320` | Narrow mobile / 400% zoom reflow | Bottom bar or collapsible drawer; single-line header actions | 1 column, full-width cards | Charts reflow cleanly to width; data table directly accessible; Body Explorer defaults to selectable system list + details |
| `390` | Standard mobile portrait | Compact bottom nav (primary routes) + overflow sheet | 1 column | Stacked metric cards; collapsible trend filters; 2D/list Body Explorer fallback on constrained GPUs |
| `768` | Tablet portrait / split-view | Left rail or compact top nav depending on orientation | 2 columns for summary cards, 1 column for dense forms | Side-by-side chart and summary stats; Body Explorer splits visual and selected-system panel vertically or 60/40 |
| `1024` | Small laptop / tablet landscape | Persistent left sidebar (`240px`) | 2 to 3 columns | Full interactive trend chart with inline keyboard legend; Body Explorer 2-pane layout (visual + inspector) |
| `1440` | Desktop widescreen | Persistent left sidebar + constrained reading measure (`max-w` per panel) | 3 to 4 summary columns; 2-column detail views | Full chart canvas with aligned summary table toggle; 3D/2D Body Explorer beside complete metric context panel |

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
