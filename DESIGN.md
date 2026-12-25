# BharatWealth design

Adapted from the Ramp analysis in [awesome-design-md](https://github.com/VoltAgent/awesome-design-md)
(analysed by getdesign.md, https://getdesign.md/design-md/ramp). That file is a third-party analysis; BharatWealth is not
affiliated with Ramp and uses none of its names, marks or fonts. This document describes what we do with it.

**Idea:** a well-kept ledger. White page, warm stone panels, near-black ink, and nothing decorative in between.

## Kept from the source
- One typeface at one weight (400). Emphasis comes from size and from ink against muted ink, never from bold.
- Two-tone headlines: the fact in ink, its explanation in muted ink, on the same line.
- Lime `#e4f222` is only ever the fill of the main action on a screen, or the marker on the current nav row. Never text, never an icon, never a chart colour.
- Charcoal is the secondary action, stone the third. No shadows: stone fill or a hairline does the grouping.
- Radii: 6px for buttons and inputs, 8px for tabs, 12px for panels. No pills.

## Changed, and why
- **Anek Latin and Anek Devanagari** instead of Lausanne. Lausanne is commercial and has no Devanagari. Anek is one family drawn in India for Indian scripts, so Hindi and English share weight and rhythm.
- **App density.** Body text is 15px and tables 14px; the source describes marketing pages, and this is a tool. The 128px section gaps become 48px.
- **Dark theme.** The source has none. Ours turns charcoal into the page and keeps the same rules.
- **Gain and loss** need a colour. Deep green and deep red are used for signed numbers only, and always with a + or − sign.
- **Charts** need more hues than lime and ink. Asset classes have a fixed order (equity, fixed income, retirement, metals, real estate, crypto, other), checked for colour-blind separation on both page colours. Single-series charts are drawn in ink.

## Money and time
- Rupees always group as lakh and crore. Numbers use tabular figures and right-align in tables.
- Every market price carries its freshness in words: Live, Delayed, Market close, Daily, Entered by you, Out of date. "Live" is reserved for feeds that are minutes old.
