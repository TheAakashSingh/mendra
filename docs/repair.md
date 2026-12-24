# Decisions and repair

## Facts
```
fact Claim
  patient: Text
  amount: Money

let c = Claim("C1", patient: "Asha", amount: 500 USD)
```
A fact has an id and is remembered. It cannot be changed in place. `Claim.find("C1")` and `Claim.all()` look facts up.

## Decisions
Rules are tried from top to bottom. Each needs a reason. The last must say `otherwise`. Rules may only use facts and pure functions, so the same facts always give the same answer. `decided_on` is the date of the decision.

`cover(c)` decides once and remembers. `cover(c, on: 2026-01-05)` sets the date. `cover.reason(c)` gives the reason.

## Repair
Inside `repair`, plain fields have the corrected values and `old claim.amount` has the value from before. `wrong_since` is when the wrong outcome took effect and `corrected_on` is the date of the correction.

| Action | Meaning |
| --- | --- |
| `pay AMOUNT to WHO` | They must be paid. A negative amount becomes a recovery |
| `recover AMOUNT from WHO` | Money must come back |
| `notify WHO, "..."` | They must be told |
| `silent for WHO because "..."` | They are not told, and why |
| `review by "..."` | A person must look |
| `cannot undo "..."` | Harm that cannot be reversed, on the record |

## What the checker insists on
- Every way the outcome can change has a repair. If an outcome pays money, `when approve changes` is needed too.
- Every affected party is told, or `silent for` says why not.
- If the new outcome pays, the repair pays. If the old one paid, the repair recovers it, says it cannot be undone, or sends it to a person.

It cannot know whether your amounts or rules are fair. Use `test` and `mendra questions` for that.

## Correcting
```
correct claim.amount to 450 USD because "Typing mistake"
correct claim.amount to 450 USD on 2026-02-01 because "Typing mistake"
```
Everything that relied on the fact is decided again, including decisions that used other decisions. A correction is recorded completely or not at all. If an earlier repair used a value that is later corrected, it is sent to a person.

If the **rules** were wrong, change the program and call `recheck("why")` on the same ledger. If a decision written under older rules is touched by a correction, it is decided again under the current rules.

## Reading the results
`balance(who, "USD")`, `notices(who)`, `reviews()`, `beyond_repair()`, `history()`, and `instructions()` with `mark_done(id)`.

## The ledger
With `--ledger file.jsonl` every entry carries the fingerprint of the one before it, so editing an old entry is noticed. Someone who can rewrite the whole file, or cut entries off its end, can still hide a change. Keep the latest fingerprint somewhere else if that matters. One program can use a ledger at a time.
