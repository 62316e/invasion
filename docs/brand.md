# Invasion UI Brand Specification

All HUD widgets, modal windows, and buttons follow one consistent design system defined in `BRAND_UI` inside [primitives.tsx](src/sdk/ui/primitives.tsx).

## Surfaces & Shapes
- **Panels (`RoundedCard`):** Smooth rounded corners (`R = 2.0`) rendered with anti-aliased `assets/ui/corner-*.png` quarter-circles + deep dark `theme.hex.surface` (`#0a0a0c`) fill (`modulatecolor`, `opacity = 0.48` for HUD panels, `0.58` for modal windows). Falls back cleanly to `BgsPlayerCard/BgCardSystem` when HTTP asset hosting is disabled.
- **Headers, buttons, and CP pills:** `style="BgsPlayerCard" substyle="BgCardSystem"` — monochrome dark frosted surfaces with subtle rounded corners.
- **No solid colored header/button backgrounds:** Use neutral dark surfaces everywhere; apply dark theme colors (`ThemeProvider`) to accent text, single-color icons, status indicators, and active highlights only.
- **Icons:** Single-color official **Lucide** icons (`assets/icons/*.png` — `globe`, `trophy`, `map`, `timer`, `x`, `chevron-left`, `chevron-right`, `thumbs-up`, `thumbs-down`) served by Invasion's HTTP endpoint and tinted via `modulatecolor` — never raw `"X"` text buttons.

## Tables & Spacing
- **Typography:** Unified crisp UI font (`BRAND_UI.fontStyle = "TextStaticSmall"`) across all panels, headers (`headerTextSize = 1.05`), tables/body (`bodyTextSize = 1.0`), buttons (`buttonTextSize = 1.0`), and metadata (`smallTextSize = 0.92`) — zero mixed mono fonts (`OswaldMono` reserved strictly for the Nadeo-matched live CP split bar).
- **Unified table rhythm:** Every table (HUD `DEDIMANIA`, HUD `LOCAL RECORDS`, `Dedimania Records` window, `Local Records` window, and `Maps` window) shares the exact same `BRAND_UI` metrics (`tableRowHeight = 4.6`, `tableSelectedRowHeight = 5.0`, `tableRowGap = 0.6`).
- **No zebra/alternating row fills:** Normal rows stay clean and transparent over the rounded panel surface.
- **Selected / active rows:** Highlighted identically across Dedimania and Local panels (`theme.hex.accent` + `55` alpha) with the taller `5.0` row height (`+0.2` top/bottom cushion).
- **Records windowing (Top 3 + Near Player):** HUD record tables always pin ranks `#1..#3` at the top and show a centered window around the current player's rank with a subtle divider when jumping past `#3`.
- **HUD rail alignment:** Left rail `x = -158`, right rail `x = 112`, unified width `46`, records aligned at `y = 51` cleanly below the TAB scoreboard map title.
- **Best Checkpoints:** Sequential individual rounded pills starting at `(-112, 89)` appended left-to-right (no single full-width top bar).

## Chat Formatting
- Prefix: `<primary>$oInvasion$z$s<muted>: <text>` (clean colon separator).
- Always render formatted player nicknames and strip raw logins.
