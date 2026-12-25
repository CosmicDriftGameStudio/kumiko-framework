---
"@cosmicdrift/kumiko-renderer": patch
---

Record pages and lists, without new options:

```kumiko-changes
[
  { "type": "improvement", "text": "A record page's primary header action is a wide button fixed to the bottom edge on phones." },
  { "type": "improvement", "text": "On phones a record page with a header names the record once, in the shell bar; the body heading stays for screen readers." },
  { "type": "improvement", "text": "A history related list never sits in a card and has a small muted heading." },
  { "type": "improvement", "text": "In the next-step box, phone number and contact action are two buttons side by side on phones." },
  { "type": "fix", "text": "Lists whose only row action is a hidden row click keep a one-column list free of its header, and get no extra Edit column when the clicked detail page offers editing." }
]
```
