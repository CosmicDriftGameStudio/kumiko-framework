---
"@cosmicdrift/kumiko-renderer": patch
---

`useScreenBar` takes a `search` option and shows the same floating search as a list screen. The large title is now switched on before the first paint, so a list opened a second time (rows from the cache) no longer starts scrolled with a small title. `useSearchCapsuleInset` and `useSearchCapsuleContentInset` are exported from the native entry.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Search and a stable large title for custom mobile screens
detail: useScreenBar accepts search ({ placeholder, onChangeText, placement? }) and hands it to the navigation header like a list does; it is removed on unmount. The large title of lists, dashboards, detail pages, the home page and useScreenBar is enabled in a layout effect instead of an effect, so a screen whose rows come from the cache is laid out under the large bar. List pages of the native app ask for it as soon as they are opened; in the brand look only when the list's own title equals its menu label, otherwise the bar stays small as before. The bottom room for the search capsule is available as useSearchCapsuleInset.
migration: None.
-->
