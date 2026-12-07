---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native record page, section pages, sheet header and help in the bar; native tabs, drawer, overflow menu, page header, step guidance, row editor, config views, JSON view, metric band, secret reveal, promo panel, month and range inputs.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native record page and layout, guidance and display pieces
detail: On iPhone a projection detail screen is now its own native page instead of the web layout: large title that collapses on scroll, status and subtitle, metrics and fields as grouped rows, related sections as rows with their count that open a section page with the list in an inset card and its add action as "+" in the bar, edit as "Edit" in the bar, and the remaining actions at the end. The page keeps the screen access and visibility gates of every other screen. Sheets show the iOS 26 header (close on the left, full title, check mark on the right), page help sits as an info button in the bar, and list screens keep their large title collapsing because nothing is drawn above the list any more. Native forms no longer show the "all fields are required" line; empty required fields say "Required" themselves instead, and an empty optional date shows a "Choose" button. The native renderer also draws 19 more building blocks instead of placeholders: tabs (system segmented control on iPhone through the new `SegmentedControl` entry of `NativeSystemControls`, a menu for more than four tabs), drawer, action overflow menu, page header, fill container, sticky action bar, step bar, step list, record steps, wizard step group, record breadcrumb, record summary, the embedded row editor, config source badge and cascade, JSON view, metric band, secret reveal and promo panel, plus month and range inputs. Only the file and image pieces, copy and share remain placeholders until the device interfaces arrive. The config cascade levels and their value and origin texts moved to modules shared by web and native.
-->
