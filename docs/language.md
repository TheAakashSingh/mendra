# The Mendra language

Blocks are made with two spaces. Comments start with `#`. Values and functions start with a small letter, types with a capital.

## Names
```
let price = 20        # never changes
var count = 0         # can change
count += 1
let ages: List<Int> = []
```

## Types
| Type | Examples |
| --- | --- |
| `Int` | `42`, `1_000_000`. Stops with an error if it gets too large |
| `Float` | `3.14` |
| `Text` | `"Hello {name}"` |
| `Bool` | `true`, `false` |
| `Date` | `2026-12-24`. `date + 7`, `date2 - date1` |
| `Money` | `99.50 USD`, `50_000 INR`. Exact; currencies never mix |
| `List<T>` | `[1, 2, 3]`, `xs[0]` |
| `Map<K, V>` | `{"a": 1}` |
| `T?` | a value or `nothing` |
| `fn(A) -> B` | a function |
| `Json` | from `parse_json` |

Lists and maps never change in place. `xs.add(4)` gives a new list, so write `xs = xs.add(4)`. It is fast.

## Functions
```
fun area(width: Float, height: Float = 1.0) -> Float
  give width * height

area(2.0)
area(height: 3.0, width: 2.0)
2.0.area(3.0)                    # any function can be called with a dot
[1, 2, 3].map(x => x * 2)        # a small function
fun first<T>(xs: List<T>) -> T?  # works for any type
  give xs.first()
```

## Your own types
```
type User
  name: Text
  email: Text?

let a = User("Asha")
let b = a with (email: "asha@example.com")

choice Shape
  Circle(radius: Float)
  Dot

match shape
  Circle(r) => say r
  Dot => say "a dot"
```
`match` must cover every option, or say `otherwise =>`. `shape is Circle` is a quick check.

## Nothing and failure
```
let n = int("42") else 0             # int gives Int?
if user.email is not nothing
  say user.email.upper()             # safe here

fun half(x: Int) -> Int!             # ! means it can fail
  if x % 2 == 1
    fail "{x} is odd"
  give x // 2

let h = half(4) else 0
let i = half(3) else why => why.length()
let j = try half(8)                  # pass the failure on
```

## Control
```
if a > b
  say "bigger"
else if a == b
  say "same"
else
  say "smaller"

let size = if a > b then "big" else "small"
for i in 1 to 10
for x in list
while count < 5
stop      # leave the loop
skip      # go to the next round
```
Operators: `+ - * / // % == != < > <= >= and or not in is`. `/` always gives a `Float`; `//` rounds down.

## Files, tests and JavaScript
```
use area, Shape from "./shapes"      # shapes.mdr must say: share fun area ...

test "area of a square"
  expect area(2.0, 2.0) == 4.0

pure extern fun hypot(a: Float, b: Float) -> Float = "Math.hypot"
```
`extern` code is trusted, not checked. Leave out `pure` if it reads or changes anything outside.

## Library
**Anywhere:** `say`, `text`, `int`, `float`, `date`, `abs`, `min`, `max`, `sqrt`, `pow`, `sin`, `cos`, `log`, `floor`, `ceil`, `round`, `range`, `interest`, `to_json`, `parse_json`, `today`, `clock`, `random`, `args`, `ask`, `read_file`, `write_file`, `file_exists`, `serve`

**Text:** `length is_empty upper lower trim split contains starts_with ends_with replace slice chars lines repeat pad_left pad_right`

**List:** `length is_empty first last at add map keep fold any all find contains sort sort_by reverse join slice unique total group_by`

**Map:** `length get put remove has keys values`

**Date:** `year month day weekday` · **Money:** `currency` · **Json:** `get text int float bool list`

Exact types are in `src/prelude.js`.
