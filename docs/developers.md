# For developers

How to build, test and change Trio. You don't need this to use it.

```sh
corepack pnpm install
corepack pnpm start    # build and run
corepack pnpm dev      # the pages, live; needs Trio running too
corepack pnpm verify   # lint, types, unit tests, build and browser tests (needs FFmpeg and Edge)
```

`server` holds the scanner, look-ups and API; `web` the pages. `tray/build.cmd` makes
`Trio.exe`. Only `server/src/fs` may touch the disk, which is what keeps the library safe.
