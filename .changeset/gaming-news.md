---
"@cosmicdrift/kumiko-gaming": patch
---

News with gifts for players: `createGameNews` from `@cosmicdrift/kumiko-gaming/news`.

<!-- kumiko-changes
feature: gaming
type: improvement
title: News with gifts
detail: createGameNews from @cosmicdrift/kumiko-gaming/news lets a game write announcements as drafts, approve them and show them from publishAt until endsAt, at most mostVisible (default 3) at the same moment. Texts are English, with the further languages of the game optional. An entry may carry a gift, collected once per player through the game grants; markRead remembers what a player read and list counts readers and collectors. The functions are write, rewrite, approve, remove, get, list, visible, collect, markRead and forget. Mount gameNewsUserDataFeature together with user-data-rights. The new tables need a migration.
-->
