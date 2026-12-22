---
'oxlint-plugin-import-zod': patch
---

Fix `prefer-zod-namespace` breaking or altering code when autofixing root and mini `core` imports, locale default imports, inline `type` specifiers and `default, * as ns` imports.
