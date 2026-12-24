# The Mendra language

Blocks are made with two spaces. Comments start with `#`. Values and functions start with a small letter, types with a capital.

## Names
```
price := 20              # := makes a name
price = 25               # = changes it
price += 1
ages: List<Int> := []    # the type is optional
```
A typing mistake cannot make a new name by accident, because `=` only works on a name that exists.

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
| `Task<T>` | a function that is still running |
| `Json` | from `parse_json` |
| `Sql`, `Html` | `sql "... {x}"`, `html "... {x}"`. Values inside are kept safe |
| `Database`, `Redis`, `Mongo` | from `connect`, `connect_redis`, `connect_mongo` |
| `Bytes` | pictures and other raw data, from `read_bytes`, uploads and `fetch` |
| `Socket` | a live connection with a visitor |

Lists and maps never change in place. `xs.add(4)` gives a new list, so write `xs = xs.add(4)`. It is fast.

## Long texts and mixed data
```
letter := """
  Dear Asha,
  your total is {20 USD}.
  """                                   # the last line shows how far the text is indented

order := json {"id": 7, "tags": ["new", 1], "note": nothing}   # values of different types side by side
say order.get("id")
```
`sql """` and `html """` work the same way. A `json` value is written with `text(order)`, and `json_response(order)` sends it.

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

a := User("Asha")
b := a with (email: "asha@example.com")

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
n := int("42") else 0             # int gives Int?
if user.email is not nothing
  say user.email.upper()             # safe here

fun half(x: Int) -> Int!             # ! means it can fail
  if x % 2 == 1
    fail "{x} is odd"
  give x // 2

h := half(4) else 0
i := half(3) else why => why.length()
j := try half(8)                  # pass the failure on
```

## Control
```
if a > b
  say "bigger"
else if a == b
  say "same"
else
  say "smaller"

size := if a > b then "big" else "small"

loop x in list
loop i from 1 to 10
loop 3 times
loop while count < 5
loop      # forever
stop      # leave the loop
skip      # go to the next round
```
Operators: `+ - * / // % == != < > <= >= and or not in is`. `/` always gives a `Float`; `//` rounds down.

## Doing many things at once
```
job := start fetch("https://example.com")   # starts now, and we go on
say "still here"
reply := wait job else problem => Response(0, problem, "")

fun slow(x: Int) -> Int
  sleep(1000)
  give x * 2

say wait_all([1, 2, 3].map(x => start slow(x)))   # one second, not three
```
`start` works with any function you call. If the function can fail, so can `wait`. Tasks take turns: another one runs only while this one waits, so ordinary code is never interrupted halfway. The program ends when all its tasks have.
```
totals := parallel(big_list, x => hard_sum(x))    # calculation on all processor cores
```
`parallel` is for heavy calculation. Each core works on a copy, so the function may only calculate: it cannot change a name outside, use a database or read the clock, and the checker makes sure of that. Small jobs are faster without it.

## The web
```
reply := try fetch("https://api.example.com/items", method: "POST", body: to_json({"a": 1}), headers: {"Authorization": "Bearer ..."}, timeout: 5000)
say reply.status
say reply.body
```
`fetch` fails if there is no answer. A status such as 404 is an answer, so check `reply.status`. It follows redirects, always checks certificates, and accepts up to 100 MB.
```
fun handle(request: Request) -> Response
  give Response(200, "Hello from {request.path}", "text/plain")

serve(8080, handle)
```
Every visitor gets a task. `serve` never returns. For anything bigger, use a router: see [web.md](web.md), which also covers HTTPS, uploads, live connections and several processor cores.

## Files, tests and native code
```
use area, Shape from "./shapes"      # shapes.mdr must say: share fun area ...
use cube from "geometry"             # a package

test "area of a square"
  expect area(2.0, 2.0) == 4.0

pure extern fun hypot(a: Float, b: Float) -> Float = "hypot"
```
`extern` calls a native (C) function. It is trusted, not checked. Leave out `pure` if it reads or changes anything outside.

## Library
**Anywhere:** `say`, `text`, `int`, `float`, `date`, `abs`, `min`, `max`, `sqrt`, `pow`, `sin`, `cos`, `log`, `floor`, `ceil`, `round`, `range`, `interest`, `to_json`, `parse_json`, `today`, `clock`, `random`, `args`, `ask`, `read_file`, `write_file`, `file_exists`, `env`, `fetch`, `serve`, `sleep`, `wait_all`

**Text:** `length is_empty upper lower trim split contains starts_with ends_with replace slice chars lines repeat pad_left pad_right`

**List:** `length is_empty first last at add map keep fold any all find contains sort sort_by reverse join slice unique total group_by`

**Map:** `length get put remove has keys values`

**Date:** `year month day weekday` · **Money:** `currency` · **Json:** `get text int float bool list`

The rest is in [library.md](library.md), [web.md](web.md) and [database.md](database.md).
