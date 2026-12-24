# Packages

A package is a git repository with a `mendra.pkg` file and at least a `main.mdr`.

```
name: shop
version: 0.1.0
needs:
  geometry: github.com/name/geometry 1.2.0
  tools: ../tools
```

| Command | What it does |
| --- | --- |
| `mendra add github.com/name/geometry` | Uses the newest version |
| `mendra add github.com/name/geometry 1.2.0` | Uses at least this version |
| `mendra add ../tools` | Uses a folder on this computer |
| `mendra install` | Gets exactly what `mendra.lock` says |
| `mendra update` | Takes newer versions that fit |

`use cube from "geometry"` reads its `main.mdr`. `use x from "geometry/extra"` reads `extra.mdr`.

## Publishing
Push your repository and give it a tag: `git tag v1.0.0`, then `git push --tags`. Only names marked `share` can be used by others.

## Versions
Each package is installed once. If two packages need 1.2.0 and 1.4.0, both get 1.4.0. 1.x and 2.x do not fit together, and neither do 0.2.x and 0.3.x; Mendra stops and tells you who needs what.

## Safety
`mendra.lock` holds a fingerprint of every file. If an author moves a tag or a file differs, nothing is installed. Installing never runs any code from a package. `mendra add` tells you when a package calls native code, which Mendra cannot check. Keep `mendra.lock` with your code, and leave `.mendra` out of it.

## Native libraries
`link: sqlite3` in `mendra.pkg` makes the functions of that library available to `extern`.
