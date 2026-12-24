# Mendra

A general-purpose programming language where wrong decisions can be repaired.

```
fun greet(name: Text) -> Text
  give "Hello, {name}!"

say greet("world")
```

Mendra reads almost like English, compiles to machine code, checks every type before it runs, and has no null errors, no silent overflow and no rounding surprises with money. It also has one thing other languages leave to you: when a program decides something about a person, **it will not compile until it also says how to put that decision right**.

```
decide cover(claim: Claim) -> approve | reject
  affects claim.patient

  reject when claim.treated > claim.policy.ends
    because "Treatment was after the policy ended"
  approve otherwise
    because "Treatment was inside the policy dates"
    pay claim.amount to claim.patient

  repair
    when reject becomes approve
      pay claim.amount to claim.patient
      notify claim.patient, "Your claim is approved after all."
    ...
```

Later, one line fixes the past: `correct policy.ends to 2026-12-31 because "The renewal was entered late"`. Mendra finds every decision that relied on that date, decides again, and works out who must be paid, told or asked.

## Start

> **This is a beta.** Nobody outside its makers has reviewed its security yet. Do not use it for real money or health data.

Mendra is one file that needs nothing else. It runs on Linux (Intel, AMD or ARM) and on a Mac with an Apple chip.

```
curl -fsSL https://github.com/TheAakashSingh/mendra/releases/latest/download/install.sh | sh
mendra new hello
cd hello
mendra run main.mdr
```

This puts it in `~/.local/bin`. On Windows, use it inside WSL. There is no version for Macs with an Intel chip.

| Command | What it does |
| --- | --- |
| `mendra run app.mdr` | Turns the program into machine code in memory and runs it |
| `mendra build app.mdr` | Makes a small program that runs on its own. Needs a C compiler such as gcc |
| `mendra test app.mdr` | Runs its tests |
| `mendra check app.mdr` | Finds mistakes without running |
| `mendra run app.mdr --ledger data.jsonl` | Keeps facts, decisions and repairs in a file |
| `mendra format app.mdr` | Tidies the spacing, the same way for everybody |
| `mendra questions app.mdr` | Lists edge cases to confirm with a person |
| `mendra history data.jsonl` | Verifies a ledger and shows what happened |
| `mendra add github.com/name/package` | Uses a package. Also `remove`, `install`, `update`, `packages` |

Learn the [language](docs/language.md), [repair](docs/repair.md), [web servers](docs/web.md), [databases](docs/database.md), the [library](docs/library.md) and [packages](docs/packages.md). For VS Code, install [Mendra from the Marketplace](https://marketplace.visualstudio.com/items?itemName=singhji-tech.mendra), or run `code --install-extension singhji-tech.mendra`: it shows mistakes as you type, completes names and tidies the file when you save.

## A database without a driver

```
type User
  name: Text
  email: Text?

db := try connect(env("DATABASE_URL") else "sqlite:app.db")
found := try db.all(User, sql "select name, email from users where name = {name}")
```

PostgreSQL, MySQL, SQLite, MongoDB and Redis are built in. A value inside `sql "..."` never becomes part of the query, so SQL injection cannot happen by accident. `html "..."` does the same for web pages. `examples/refund_desk.mdr` is a whole web app in about 150 lines: sign-in, forms, database and repairable decisions.

## A whole backend in one file

```
app := router()
  .get("/users/:id", r => json_response({"id": r.param("id")}))
  .post("/photos", save_photo)
  .socket("/chat", chat)
  .files("/", "public")

app.listen(443, domain: "example.com", workers: 0)
```

Routes, uploads, live connections, signed tokens, automatic HTTPS certificates and all processor cores, with nothing to install. `examples/chat` is a live chat with accounts and photos.

## Many things at once

```
jobs := ["https://a.example", "https://b.example"].map(url => start fetch(url))
loop job in jobs
  reply := wait job else problem => Response(0, problem, "")
  say reply.status
```

`start` runs any function as a light task, and `wait` gets its result. No callbacks, and no special kind of function.

## How it works

The compiler checks the program and writes C. `mendra run` turns that into machine code in memory with a built-in copy of TinyCC. `mendra build` uses your C compiler with full optimisation. The engine in `native/` has its own garbage collector, tasks, HTTPS client, web server and clients for PostgreSQL, MySQL, MongoDB and Redis. SQLite is included. The compiler itself is written in JavaScript and runs inside the `mendra` file on a small built-in engine; Node is only needed to build or test Mendra itself.

`node --test test/*.test.js` runs every test program both natively and in the browser engine. `node test/differential.mjs 1000 1` compares the two on random programs. Set `MENDRA_TEST_POSTGRES`, `MENDRA_TEST_MYSQL`, `MENDRA_TEST_MONGO` or `MENDRA_TEST_REDIS` to an address to include those.

## What 0.4 cannot do yet

- Workers and `parallel` use all cores but share no memory. Tasks made with `start` take turns on one core.
- There is no public list of packages to search.
- No HTTP/2, streaming answers or built-in limit on how often a visitor may ask.
- No interfaces or traits: a function can work for any type, but cannot ask what that type can do.
- No version for Windows itself or for Intel Macs. On a Mac, only SQLite is tested automatically; the other databases are tested on Linux.
- Automatic certificates were tested with a local certificate server, not yet with Let's Encrypt itself.
- Native functions called with `extern` are trusted, not checked, and can only take numbers, text and true/false.
- Syntax may still change before 1.0. Nobody outside its makers has reviewed its security yet.
- Pay, recover and notify are **instructions**. Mendra records them; your code must carry them out and call `mark_done`.

Licensed under Apache 2.0. The `mendra` file also contains TinyCC (LGPL 2.1), QuickJS-ng (MIT), Mbed TLS (Apache 2.0) and SQLite (public domain); see NOTICE.
