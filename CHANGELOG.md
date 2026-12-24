# Changes

## 0.4.1 - 2026-12-24

The first public beta.

- A version for Macs with an Apple chip.
- Fixed: on a Mac, a task that waited never woke up.
- The installer knows Mac and Linux, and checks the fingerprint of what it downloads.
- Every release is built and tested on Intel, ARM and Apple computers.

What Mendra can do is in the README, and what came before is in CHANGELOG.md.

## 0.4.0 - 2026-12-24

- `router()`: routes, path values, checks before every request, files, CORS.
- Uploads and a `Bytes` type for pictures and other raw data. Databases and `fetch` use it too.
- Live connections (WebSockets).
- Signed tokens: `make_jwt` and `read_jwt`.
- MySQL and MariaDB through `connect`. MongoDB through `connect_mongo`, Atlas included. Redis through `connect_redis`.
- HTTPS in the server, with certificates from Let's Encrypt that come and renew by themselves.
- `workers` runs a server on several processor cores, and `parallel` does the same for heavy calculation.
- Servers finish what they began before they stop.
- `json {...}` for data of mixed types, and `"""` for texts of several lines.
- Uploads get time according to their size, so slow phones can finish.
- `%` is faster.
- `examples/chat`, a live chat with accounts and photos.

What changed for old programs: `router` and `Router` are now library names. `reply.body` is empty for pictures and other raw data; use `reply.bytes`.

## 0.3.0 - 2026-12-24

- Databases: PostgreSQL and SQLite are built in, with typed rows, transactions and shared connections. `sql "..."` keeps values out of the query.
- `html "..."` makes values safe in web pages.
- `from_json(Type, text)` reads JSON straight into your own types.
- New library: passwords, tokens, signatures, forms, cookies, patterns, CSV, base64, time, files, folders and running other programs.
- `mendra format` tidies a file.
- A version for ARM Linux.
- `examples/refund_desk.mdr`, a complete web app.
- `a else e => b else c` now means "if b fails too, use c".
- `\r` can be written in a text.
- Fixed: a text inside a text inside a text could be cut off with "This text never ends".
- Fixed: one mistake in a line that makes a name could cause many false ones after it.

Ledgers made by 0.1 and 0.2 still work.

## 0.2.0 - 2026-12-24

- Programs are now real machine code. Node is no longer needed to run anything.
- One way to make a name: `total := 0`. `let` and `var` are gone.
- One word for every loop: `loop`. `for` and `while` are gone.
- Tasks: `start`, `wait`, `wait_all`, `sleep`.
- Web calls with `fetch`, and a web server that serves many visitors at once.
- Packages: `add`, `remove`, `install`, `update`, with a lock file.
- VS Code shows mistakes as you type and completes names.
- `extern` now calls native (C) functions instead of JavaScript.
- Too many decimals in an amount of money is now found before running.

Ledgers made by 0.1 still work.

## 0.1.0 - 2026-12-24

First release.
