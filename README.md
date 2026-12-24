# Mendra

A general-purpose programming language where wrong decisions can be repaired.

```
fun greet(name: Text) -> Text
  give "Hello, {name}!"

say greet("world")
```

Mendra reads almost like English, checks every type before it runs, and has no null errors, no silent overflow and no rounding surprises with money. It also has one thing other languages leave to you: when a program decides something about a person, **it will not compile until it also says how to put that decision right**.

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

You need Node 20 or newer. In this folder:

```
npm link
mendra new hello
mendra run hello/main.mdr
```

| Command | What it does |
| --- | --- |
| `mendra run app.mdr` | Runs a program |
| `mendra run app.mdr --ledger data.jsonl` | Runs it and keeps facts, decisions and repairs in a file |
| `mendra check app.mdr` | Finds mistakes without running |
| `mendra test app.mdr` | Runs its tests |
| `mendra questions app.mdr` | Lists edge cases to confirm with a person |
| `mendra build app.mdr` | Makes one JavaScript file that needs only Node |
| `mendra history data.jsonl` | Verifies a ledger and shows what happened |

Learn the language in [docs/language.md](docs/language.md) and repair in [docs/repair.md](docs/repair.md). `editors/vscode` has colouring for VS Code.

## What 0.1 cannot do yet

- **No async.** There is a web server, but no built-in way to call other web services while running. This is the biggest gap.
- **No package manager.** You can split a program into files and call JavaScript with `extern`.
- **It runs on Node**, by compiling to JavaScript. It does not make native programs.
- **No editor server yet**, so no autocomplete or errors while typing.
- **Syntax may change** before 1.0.
- Pay, recover and notify are **instructions**. Mendra records them; your code must carry them out and call `mark_done`.

Licensed under Apache 2.0.
