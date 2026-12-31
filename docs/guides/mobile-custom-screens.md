---
status: reference
verified: 2026-12-18
evidence: "packages/renderer/src/native/system-cells.tsx, system-sheet.tsx, row-swipe.tsx, home-parts.tsx, index.ts; packages/renderer/src/native/__tests__/system-cells.test.tsx, system-sheet.test.tsx; packages/renderer/src/app/custom-screens.tsx; samples/native-shell/App.tsx"
---

# Hand-built native screens from system cells

Your own screen in the phone app can look like the system's apps: you build it from ready blocks, without styling.

```tsx illustration {6,15}
import { KumikoNativeRoot, NativeGroup, NativeValueCell } from "@cosmicdrift/kumiko-renderer/native";

function ReportScreen() {
  return (
    <NativeGroup title="This month">
      <NativeValueCell label="Open items" value="3" />
    </NativeGroup>
  );
}

// Keep the props the template already passes.
<KumikoNativeRoot
  serverUrl={SERVER_URL}
  appName={APP_NAME}
  customScreens={{ ...NOTIFICATION_SCREENS, report: ReportScreen }}
/>;
```

Put it in the app file of your copy of the [native shell](./mobile-version.md); `SERVER_URL`, `APP_NAME` and `NOTIFICATION_SCREENS` are already there. The screen shows a grouped list with title and value, in your theme's colors.

## Declare the screen

```ts illustration {5}
r.screen({
  id: "report",
  type: "custom",
  renderer: { react: { __component: "ReportScreen" } },
  native: "implemented",
});
```

Add a menu entry for the screen as for any other screen.

## Pick a block

| I want | Use |
| --- | --- |
| A group of rows | `NativeGroup` |
| A row that opens something | `NativeCell` |
| A mail list row with swipe | `NativeMailRow` |
| An input | `NativeTextCell`, `NativeSwitchCell` |
| A form in a sheet | `NativeSheet` |
| An empty view | `NativeContentUnavailable` |

## Set title, buttons and search

Call `useScreenBar` (same import) inside your screen; `valid`, `save` and `discard` are yours.

```tsx illustration {4}
useScreenBar({
  title: "New report",
  titleMode: "inline",
  buttons: [{ key: "save", label: "Save", symbol: "checkmark", emphasis: "prominent", disabled: !valid, onPress: save }],
  menu: [{ key: "discard", label: "Discard draft", destructive: true, onPress: discard }],
});
```

## Details

<details>
<summary>Why use these blocks</summary>

Without help a hand-built screen ends up with its own cards, colour bars and text links, and looks like a web page in an app. The renderer exports the blocks the generated screens use: grouped lists, mail rows, forms with unframed inputs, and sheets with a cross and a check mark. Colours and fonts come from the theme. None of the blocks takes a style prop, so your screen needs no `StyleSheet` for colour or type.

All blocks come from `@cosmicdrift/kumiko-renderer/native`. Symbols are neutral keys (`"check-circle-fill"`, `"chevron-right"`, `"camera"`); the binding turns them into SF Symbols or Material symbols. On Android the same blocks draw a plain Material list.

</details>

<a id="the-blocks"></a>

<details>
<summary>All blocks with their props, swipe actions and sheets</summary>

| Block | What it is |
| --- | --- |
| `NativeGroup` `{ title?, footer?, children }` | Rounded group on the grouped background. `title` stands above, `footer` (13 pt, grey) below. Draws the rules between its cells. |
| `NativeCell` `{ title, subtitle?, value?, count?, symbol?, tone?, chevron?, destructive?, accent?, onPress }` | A row that opens a page or runs something. `value` or `count` stands grey before the chevron. |
| `NativeValueCell` `{ label, value, numberOfLines? }` | A read-only value: label left, value right. `numberOfLines` cuts a long value. |
| `NativeButtonCell` `{ title, onPress, destructive?, disabled?, symbol? }` | A line in the accent colour; `destructive` makes it red. Put a destructive one in a group of its own. |
| `NativeTextCell` `{ value, onChangeText, placeholder, multiline?, minLines?, accessibilityLabel?, maxLength?, onFocus?, ref? }` | An input without a frame. `multiline` gives `minLines` lines (default 4). `ref` is the text input itself. |
| `NativeSwitchCell` `{ title, subtitle?, value, onValueChange, disabled? }` | A row with the system switch at its end and a rule like the other cells. |
| `NativeParagraphCell` `{ text, numberOfLines?, variant?, onTruncatedChange? }` | Running text in a group; `numberOfLines` cuts it with an ellipsis. `variant` is `"body"` (default), `"muted"` (secondary label colour) or `"footnote"` (13 pt, secondary label colour), e.g. for quoted threads. `onTruncatedChange(true \| false)` reports once and on every change whether the cut hides text, e.g. to show a "Whole message" menu entry only then; it needs `numberOfLines`. |
| `NativeSectionHeader` `{ title }` | A section header outside any group, like "Mailboxes" in Mail. `NativeGroup.title` draws the same header above its group. |
| `NativeStatusCell` `{ tone, text, subtitle?, numberOfLines? }` | A notice: a symbol in the colour of the tone (`ok`, `warn`, `bad`, `info`), the text in the normal text colour. |
| `NativeMailRow` `{ avatarText?, title, time, subject, preview, urgent?, flag?, ruled?, onPress, swipeActions?, menuActions? }` | A row of a mail list: sender and time, subject on one line, preview on two. `urgent` is a red dot, `flag` a warning mark; both texts are what screen readers say. |
| `NativeTitleSubtitle` `{ text }` | The grey line under a large title: "Updated 00:57". |
| `NativeContentUnavailable` `{ symbol, title, text? }` | The empty view: a large grey symbol, a title, one line. |
| `NativeSheet` `{ open, title, onCancel, onDone, doneDisabled?, dirty?, doneLabel? }` | A sheet with a cross on the left and a check mark on the right. With `dirty` the sheet asks before it closes. |
| `NativeSwipe` `{ actions, children }` | The swipe hull of `NativeMailRow`, for your own rows. Two actions fit; a `danger` one takes the second place. |
| `NativeButton` with `variant="primary"` and `width="full"` | The one prominent button of a screen. It is not new: use it, not a drawn bar. |

`NativeSwipe` and the `swipeActions` of `NativeMailRow` take actions as `{ id, label, symbol?, tone?, onPress }` with `tone` one of `"ok"` (green), `"warn"` (orange), `"danger"` (red) or `"neutral"`. Swiping is iPhone only; give the same actions as `menuActions` (`{ id, title, symbol?, destructive?, onPress }`) so Android has them in the hold menu.

A dirty `NativeSheet` on iPhone turns its cross into a menu with one "Discard" entry and switches the swipe-down off. Where the system header is not available the sheet draws its own header, shows the done button in the footer, and asks through the system question.

</details>

<a id="the-navigation-bar-of-your-own-screen"></a>

<details>
<summary>The navigation bar: all options, large titles, search</summary>

`useScreenBar({ title?, titleMode?, buttons?, menu?, search? })` from `@cosmicdrift/kumiko-renderer/native` sets what the bar shows. It runs on mount, follows every render and clears the bar on unmount; outside a navigator (a sheet) it does nothing.

| Option | Effect |
| --- | --- |
| `title` | Title of the page. |
| `titleMode` | `"large"` is the system's large title, `"inline"` keeps it small in the bar. |
| `buttons` | `HeaderButtonSpec[]` (`key`, `label`, `symbol`, `emphasis`, `disabled`, `destructive`, `onPress`). `symbol: "checkmark"` with `emphasis: "prominent"` is the confirm button in the tint; `disabled: true` draws it locked. |
| `menu` | Entries `{ key, label, symbol?, destructive?, disabled?, onPress }` of the "..." system menu, drawn as the last button. |
| `search` | `{ placeholder, onChangeText, placement? }`: the search of a framework list. On iPhone the floating capsule at the bottom, on Android the search in the bar. The system field keeps the text, `onChangeText` reports every change; it is removed when the screen unmounts or the option goes away. Web has no navigation bar and ignores it. Only for a page without a framework list as its body: such a list sets its own search and buttons, and the two would overwrite each other. |

`titleMode: "large"` is switched on before the first paint, so a list in a `FlatList` with `contentInsetAdjustmentBehavior="automatic"` starts below the large title even when its rows come from the cache.

With `search` the last rows must clear the floating capsule: `useSearchCapsuleInset(hasSearch)` returns the bottom room in points (0 without a capsule), `useSearchCapsuleContentInset(hasSearch)` the same as a `contentInset`.

```tsx illustration
const [query, setQuery] = useState("");
useScreenBar({ title: "Reports", titleMode: "large", search: { placeholder: "Search", onChangeText: setQuery } });
const bottom = useSearchCapsuleInset(true);
return <FlatList data={rows.filter(matches(query))} contentContainerStyle={{ paddingBottom: bottom }} contentInsetAdjustmentBehavior="automatic" renderItem={renderRow} />;
```

</details>

<a id="example-an-inbox-row-and-a-form-in-a-sheet"></a>

<details>
<summary>Full example: a mail list row and a reply sheet</summary>

```tsx illustration
import {
  NativeButtonCell,
  NativeCell,
  NativeGroup,
  NativeMailRow,
  NativeSheet,
  NativeStatusCell,
  NativeTextCell,
  NativeTitleSubtitle,
} from "@cosmicdrift/kumiko-renderer/native";

function Inbox({ entries, open, reply }: InboxProps) {
  return (
    <>
      <NativeTitleSubtitle text={`Updated ${entries.updatedAt}`} />
      {entries.rows.map((row, index) => (
        <NativeMailRow
          key={row.id}
          ruled={index > 0}
          avatarText={row.initials}
          title={row.sender}
          time={row.when}
          subject={row.headline}
          preview={row.sentence}
          urgent={row.urgent ? "Urgent" : undefined}
          flag={row.unconfirmed ? "Sender not confirmed" : undefined}
          onPress={() => open(row.id)}
          swipeActions={[{ id: "done", label: "Done", symbol: "check", tone: "ok", onPress: () => row.markDone() }]}
          menuActions={[{ id: "done", title: "Done", symbol: "check", onPress: () => row.markDone() }]}
        />
      ))}
    </>
  );
}

function ReplySheet({ open, onCancel, onSend, text, setText, apartment, pickApartment }: ReplyProps) {
  return (
    <NativeSheet
      open={open}
      title="Reply"
      onCancel={onCancel}
      onDone={onSend}
      doneDisabled={text.trim() === ""}
      dirty={text !== ""}
    >
      <NativeGroup footer="Your answer goes to the sender.">
        <NativeTextCell value={text} onChangeText={setText} placeholder="Your answer" multiline />
      </NativeGroup>
      <NativeGroup>
        <NativeCell title="Apartment" value={apartment ?? "None"} onPress={pickApartment} />
        <NativeStatusCell tone="warn" text="No cost limit set" />
      </NativeGroup>
      <NativeGroup>
        <NativeButtonCell title="Discard draft" destructive onPress={onCancel} />
      </NativeGroup>
    </NativeSheet>
  );
}
```

</details>
