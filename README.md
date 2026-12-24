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

Copy `bin/mendra` (Linux, 64-bit Intel or AMD) to a folder on your path. It is one 5 MB file and needs nothing else.

```
sudo cp bin/mendra /usr/local/bin/
mendra new hello
cd hello
mendra run main.mdr
```

On Windows, use it inside WSL. On a Mac or on ARM, run `sh build.sh` to make it from source; that is not tested yet.

| Command | What it does |
| --- | --- |
| `mendra run app.mdr` | Turns the program into machine code in memory and runs it |
| `mendra build app.mdr` | Makes a small program that runs on its own. Needs a C compiler such as gcc |
| `mendra test app.mdr` | Runs its tests |
| `mendra check app.mdr` | Finds mistakes without running |
| `mendra run app.mdr --ledger data.jsonl` | Keeps facts, decisions and repairs in a file |
| `mendra questions app.mdr` | Lists edge cases to confirm with a person |
| `mendra history data.jsonl` | Verifies a ledger and shows what happened |
| `mendra add github.com/name/package` | Uses a package. Also `remove`, `install`, `update`, `packages` |

Learn the language in [docs/language.md](docs/language.md), repair in [docs/repair.md](docs/repair.md) and packages in [docs/packages.md](docs/packages.md). For VS Code, copy `editors/vscode` to `~/.vscode/extensions/mendra`: it shows mistakes as you type and completes names.

## Many things at once

```
jobs := ["https://a.example", "https://b.example"].map(url => start fetch(url))
loop job in jobs
  reply := wait job else problem => Response(0, problem, "")
  say reply.status
```

`start` runs any function as a light task, and `wait` gets its result. No callbacks, and no special kind of function.

## How it works

The compiler checks the program and writes C. `mendra run` turns that into machine code in memory with a built-in copy of TinyCC. `mendra build` uses your C compiler with full optimisation. The engine in `native/` has its own garbage collector, tasks, HTTPS client and web server. The compiler itself is written in JavaScript and runs inside the `mendra` file on a small built-in engine; Node is only needed to build or test Mendra itself.

`node --test` runs every test program both natively and in the browser engine. `node test/differential.mjs 1000 1` compares the two on random programs.

## What 0.2 cannot do yet

- Tasks share one processor core. They are for waiting on many things, not for heavy calculation in parallel.
- There is no public list of packages to search, and no database library yet.
- Tested only on 64-bit Linux.
- Native functions called with `extern` are trusted, not checked, and can only take numbers, text and true/false.
- Syntax may still change before 1.0. Nobody outside its makers has reviewed its security yet.
- Pay, recover and notify are **instructions**. Mendra records them; your code must carry them out and call `mark_done`.

Licensed under Apache 2.0. The `mendra` file also contains TinyCC (LGPL 2.1), QuickJS-ng (MIT) and Mbed TLS (Apache 2.0); see NOTICE.
