# Feature: Per-field copy buttons on the Inventory Drawer's Details tab

**Status:** Implemented in this repo. `docker compose -f docker-compose.dev.yml
build frontend` (`tsc && vite build`) passed clean after each of the three
iterations below. Not deployed — the image was built but no container was
restarted. No backend changes, no test suite run (frontend-only, no test
coverage exists for this component).

**Where:** Inventory → click a row to open the Equipment Detail Drawer → the
**Details** tab (the drawer's default tab).
`frontend/src/components/inventory/drawer/DetailsTab.tsx`.

## Request

Let a user copy the value of any individual field shown on the Details tab
(Asset Tag, Name, Brand, Model, Serial #, Vendor, PO #, etc.) with one click,
instead of having to manually select and copy the text.

This went through three rounds in the same session:

1. First pass misread the request as "copy everything on the tab in one shot"
   and added a single **Copy All** button that serialized every field into one
   clipboard blob.
2. User corrected: they wanted a **small copy icon next to each individual
   field's value** (Asset Tag, Name, Brand, Model, etc.), not one bulk button.
   Rebuilt around that instead.
3. User then asked for two polish changes to the per-field version: (a) the
   copy icons should be hidden until the field row is hovered, and (b) the
   field values looked smaller than expected once the icons were added — bump
   the font size back up.

The final, shipped shape is #2 + #3. #1 was fully replaced, not layered on top
of.

## Change

Every field row got wrapped in a small flex container holding the existing
value `Typography` plus a conditionally-rendered copy icon:

- **State:** one `copiedField: string | null` in `DetailsTab`, keyed by a
  per-field string key (`'assetTag'`, `'serialNumber'`, `'purchasePrice'`,
  etc.) — not one boolean per field.
- **`handleCopy(fieldKey, value)`:** `navigator.clipboard.writeText(value)`,
  set `copiedField = fieldKey`, clear it after 2000ms via `setTimeout` (the
  timeout only clears if it's still the same field, so a later copy's timer
  can't stomp a newer one).
- **`copyButton(fieldKey, value)` helper:** returns `null` when the value is
  falsy or the `'—'` placeholder (nothing meaningful to copy — e.g. an empty
  Brand or unset Purchase Date gets no icon at all). Otherwise renders a small
  `IconButton` (`ContentCopyIcon`, swapping to `CheckIcon` while
  `copiedField === fieldKey`) with `className="copy-btn"`.
- **Hover-reveal:** each field row's wrapping `Box` carries
  `'&:hover .copy-btn': { opacity: 1 }`; the icon button's own base `sx` sets
  `opacity: copiedField === fieldKey ? 1 : 0` with a `0.15s` transition, plus
  `'&:focus-visible': { opacity: 1 }` so keyboard-tabbing to it doesn't leave
  it invisible. The ancestor `:hover` selector has higher CSS specificity than
  the button's own base opacity rule, so hovering always wins regardless of
  `copiedField` state, and the "Copied!" checkmark stays visible for its full
  2s window even after the mouse leaves the row.
- **Font size:** value fields changed from `variant="body2"` to
  `variant="body1"`. The two footer timestamp fields (Created / Last Updated)
  went from `variant="caption"` to `variant="body2"` — bumped one step, but
  deliberately kept smaller than the main fields since they're secondary
  metadata, not primary content.
- Every field's pre-existing per-field styling (monospace on Serial #/PO #,
  `wordBreak` on Description/Serial #, the disabled color on an unassigned
  "Assigned To", the secondary color on Disposal Reason/Notes) was preserved
  unchanged — only wrapped, not restyled.

Fields covered: Asset Tag, Name, Description, Condition, Brand, Model,
Category, Serial #, Vendor, PO #, Purchase Price, Purchase Date, Funding
Source, Assigned To, Campus / Location, Room, Disposal Date, Disposal Reason,
Notes, Created, Last Updated. The section header labels, the status/condition
chips row, and section `Divider`s were left untouched.

No prop or API changes to the parent `EquipmentDetailDrawer` — everything is
self-contained inside `DetailsTab.tsx`. No new dependency: reuses the
`navigator.clipboard.writeText` + `ContentCopyIcon`/timeout-based "Copied!"
pattern already present elsewhere in this codebase
(`frontend/src/components/IntuneBitLockerDialog.tsx`).

### Files changed

- `frontend/src/components/inventory/drawer/DetailsTab.tsx` (only source
  change)

### Reference: final `copyButton` helper + one representative field row

```tsx
const [copiedField, setCopiedField] = useState<string | null>(null);

const handleCopy = (fieldKey: string, value: string) => {
  void navigator.clipboard.writeText(value);
  setCopiedField(fieldKey);
  setTimeout(() => setCopiedField((prev) => (prev === fieldKey ? null : prev)), 2000);
};

const copyButton = (fieldKey: string, value: string | null | undefined) => {
  if (!value || value === '—') return null;
  return (
    <IconButton
      size="small"
      className="copy-btn"
      title={copiedField === fieldKey ? 'Copied!' : 'Copy'}
      onClick={() => handleCopy(fieldKey, value)}
      sx={{
        p: 0.25,
        opacity: copiedField === fieldKey ? 1 : 0,
        transition: 'opacity 0.15s ease',
        '&:focus-visible': { opacity: 1 },
      }}
    >
      {copiedField === fieldKey ? <CheckIcon sx={{ fontSize: 16 }} /> : <ContentCopyIcon sx={{ fontSize: 16 }} />}
    </IconButton>
  );
};

// ...one field row (Asset Tag), same shape repeated for every other field:
<Box>
  <Typography variant="caption" color="text.secondary" display="block">Asset Tag</Typography>
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, '&:hover .copy-btn': { opacity: 1 } }}>
    <Typography variant="body1" fontWeight={600}>{item.assetTag}</Typography>
    {copyButton('assetTag', item.assetTag)}
  </Box>
</Box>
```

## Decisions worth knowing

- **Per-field, not bulk.** The first implementation (a single "Copy All"
  button serializing the whole tab into one `Label: Value` text block) was
  explicitly rejected by the user in favor of per-field icons. If recreating
  this upstream, don't build the bulk version at all.
- **Icon omitted for empty fields**, not just disabled — an unset field (shown
  as `—`) gets no copy affordance at all, since there's nothing useful to
  copy.
- **Hover-reveal relies on CSS specificity, not extra state.** The row's
  `&:hover .copy-btn` selector (two classes + a pseudo-class) always beats the
  button's own single-class base-opacity rule, so there's no need to track
  per-row hover in React state or fight rule ordering.
- **Timestamps kept visually secondary.** When asked to make "those fields"
  bigger, the two footer timestamps were bumped one step (`caption` →
  `body2`) rather than matched to the main fields (`body1`), to preserve the
  existing visual hierarchy between primary data and metadata.

## Verification performed

- `docker compose -f docker-compose.dev.yml build frontend` — `tsc && vite
  build` succeeded with zero type errors, run after each of the three
  iterations (Copy All → per-field → hover-reveal/font-size).
- `docker compose -f docker-compose.dev.yml build backend` — succeeded
  (cached; unaffected by this frontend-only change).
- **Not verified:** no runtime click-through in a browser. Nobody confirmed in
  a live drawer that hovering actually reveals the icons, that a click
  actually lands the value on the OS clipboard, or how the layout looks on a
  narrow/mobile viewport where hover has no equivalent (tapping still
  triggers the click handler; there is just no visual hover affordance on
  touch).

## Local spec docs

- `.github/docs/subagent_docs/inventory_drawer_copy_details_spec.md` — updated
  in place across the "Copy All" → per-field pivot (Phase 1 spec, this repo's
  CLAUDE.md workflow).

---

## Prompt for Claude — recreate this feature upstream

> In this repo, find the Inventory item detail drawer/panel (a side panel or
> modal that opens when you click an inventory/equipment row, usually with
> tabs like Details / Damage / Repairs / Invoices / Checkouts / Changes — or
> it may still be one large un-split component; don't assume the exact file
> name or that it's already split into per-tab files, search for it). Inside
> its **Details** tab/section — the one showing read-only fields like Asset
> Tag, Name, Brand, Model, Category, Serial #, Vendor, PO #, Purchase
> Price/Date, Funding Source, Assigned To, Location/Room, and similar — add a
> small copy-to-clipboard icon next to **each individual field's value**.
>
> **Important — do not build a single "copy everything" button.** That was
> the first approach tried and it was explicitly rejected in favor of one
> small icon per field. Each icon copies only that one field's own displayed
> value (the already-formatted string — e.g. a formatted currency or date, not
> the raw underlying value).
>
> Before writing new clipboard code, check whether this codebase already has
> a copy-to-clipboard pattern elsewhere (in the source repo it was a
> `navigator.clipboard.writeText(...)` call paired with an icon that swaps to
> a checkmark and a "Copied!" label/tooltip for ~2 seconds via `setTimeout`,
> with no toast/snackbar library involved). If a similar pattern exists,
> reuse it — same API, same timing, same visual language — rather than adding
> a new library or a different confirmation style.
>
> Implementation shape to follow:
> - One local state value tracking *which* field was last copied (a single
>   `string | null` keyed by a per-field identifier), not one boolean per
>   field.
> - A small helper that, given a field key and its current display value,
>   returns `null` (renders nothing) when the value is empty or is whatever
>   placeholder this codebase uses for "no value" (e.g. an em dash) — don't
>   show a copy icon next to a field that has nothing worth copying. Otherwise
>   render the icon button, wired to write that value to the clipboard, set
>   the "last copied" state to this field's key, and clear it after ~2
>   seconds (guard the timeout so an older field's clear can't cancel a newer
>   copy).
> - Wrap each field's existing value text in a small flex row alongside this
>   icon, without changing that field's own existing styling (monospace
>   fonts, word-break rules, disabled/secondary text colors, etc. on specific
>   fields should carry over untouched — only add the icon next to them).
>
> Then apply two refinements on top, since both were requested as follow-ups
> in the source session and are part of the finished feature, not optional
> extras:
>
> 1. **Hover-reveal.** The copy icons should be invisible by default and only
>    appear when the user hovers that specific field's row — not shown
>    everywhere at once. Implement this with a CSS rule on each field row's
>    container targeting a class on the icon button (something like
>    `'&:hover .copy-btn': { opacity: 1 }`) combined with the icon's own base
>    style setting opacity to 0 by default (and to 1 whenever that field is
>    the currently-"just copied" one, so the checkmark confirmation doesn't
>    disappear the instant the mouse leaves). Also make the icon visible on
>    keyboard focus (a `:focus-visible` rule) so it isn't only reachable by
>    mouse hover.
> 2. **Bigger field font.** After adding the icons, the field values read as
>    smaller than before even though no font-size prop had actually changed —
>    bump the value text up one MUI typography step from what it was
>    (`body2` → `body1` in the source repo) so the fields read as prominent
>    again. If any of the same fields use a deliberately smaller/secondary
>    variant for less-important metadata (e.g. "Created" / "Last Updated"
>    timestamps at the bottom, if this drawer has them), bump those up one
>    step too but keep them smaller than the primary fields — preserve the
>    existing visual hierarchy between main data and secondary metadata rather
>    than making everything the same size.
>
> Confirm which fields exist and how they're conditionally shown in *this*
> repo's version of the drawer before assuming the same field list as another
> app — add the copy icon to whichever fields are actually rendered, including
> any conditional ones (e.g. a Disposal section only shown for
> disposed/retired items, or a Notes section only shown when notes exist),
> matching each field's own existing show/hide condition exactly.
>
> No backend, schema, or shared-types changes should be needed — this is
> frontend-only, reusing an existing clipboard pattern. After implementing,
> run whatever this repo's build/typecheck command is (check for a documented
> preflight or CI script first, and don't assume `npm run build` runs on the
> host — some repos build exclusively inside Docker) to confirm the change
> compiles cleanly, and follow this repo's own contribution workflow (spec →
> implement → review → build validation → commit message) if one is defined
> in its root `CLAUDE.md` or equivalent.
