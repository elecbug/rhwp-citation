# Citation Style Language files

The three unmodified styles below come from the [CSL styles repository at commit 5946401](https://github.com/citation-style-language/styles/tree/594640167a3fc6afe3d422049dedfa808c78f96a). The files retain the authors, contributors and license notices in their XML metadata. They are distributed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

| File | Style | Authors |
| --- | --- | --- |
| [ieee.csl](https://github.com/citation-style-language/styles/blob/594640167a3fc6afe3d422049dedfa808c78f96a/ieee.csl) | IEEE Reference Guide, 2023 | Michael Berkowitz and contributors |
| [modern-language-association.csl](https://github.com/citation-style-language/styles/blob/594640167a3fc6afe3d422049dedfa808c78f96a/modern-language-association.csl) | MLA Handbook, 9th edition | Sebastian Karcher, Andrew Dunning and contributors |
| [chicago-author-date.csl](https://github.com/citation-style-language/styles/blob/594640167a3fc6afe3d422049dedfa808c78f96a/chicago-author-date.csl) | Chicago Manual of Style, 18th edition, author-date | Andrew Dunning |

APA, Vancouver and Harvard are supplied by [@citation-js/plugin-csl](https://github.com/citation-js/citation-js/tree/main/packages/plugin-csl). The CLI reads the bundled files from disk. Vite includes the same XML in the browser build. Neither fetches styles at runtime.

With `--fonting`, [the renderer](../src/bibliography.ts) makes an in-memory copy that moves italic formatting from each affected text variable to a group containing that single variable. This keeps citeproc-js from dropping italics on Korean titles. The source files stay unchanged. [CSL formatting rules](https://docs.citationstyles.org/en/stable/specification.html#formatting) determine which spans receive emphasis.
