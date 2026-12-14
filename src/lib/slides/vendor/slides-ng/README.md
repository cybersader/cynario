# Slides NG step transforms

These three TypeScript files are byte-for-byte copies from `cybersader/obsidian-slides-ng`, local branch `slides/portable-step-transforms`, commit `fc031b2880fdf4ccb44f894f5f1ba8c10a7b2659`. The plugin's deck renderer calls this same `applyStepTransforms` export. The included MIT license covers the copies. To update, copy the same paths from one reviewed upstream commit and run the slide projection and audience tests.

The transform produces HTML, not safe HTML. Cynario sanitizes it and projects only visible fragment groups before creating a slide frame, presenter preview, or audience payload. Reveal scripts and Obsidian APIs are not part of this import.
