# The pinned SDK

The harness tests `@tensorpass/aiconnect` built from `main` at
[`3ffa613`](https://github.com/tensorpass/aiconnect/commit/3ffa613477a9fa80b58c49cf6172a3db1b0aa5fb), not npm's
0.1.23: the safety fixes of 15 December 2026 are on `main` only. `PIN.json` records the tarball's hash, and every trial
log's manifest checks it.

Rebuild the tarball (Node 26 or newer):

```sh
git clone https://github.com/tensorpass/aiconnect.git vendor/aiconnect
cd vendor/aiconnect && git checkout 3ffa613477a9fa80b58c49cf6172a3db1b0aa5fb
npm ci --ignore-scripts
npm run build -w packages/core
npm pack ./packages/core --pack-destination ../packs
```

A rebuilt tarball may hash differently (npm pack records file times), so check the code by commit, not by hash.
