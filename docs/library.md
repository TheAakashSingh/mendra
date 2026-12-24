# The library

Everything here is built in. Exact types are in `compiler/prelude.js`.

## JSON
```
type User
  name: Text
  age: Int?

user := from_json(User, "\{\"name\": \"Asha\"\}") else problem => User(problem)
say to_json(user)
```
`from_json(Type, text)` checks everything and says what is wrong: `name should be a text, but it is a number`. It also reads `List<User>`, `Map<Text, Int>` and choices. `parse_json(text)` gives a `Json` value to explore by hand.

## Web pages
```
name := "<script>"
page := html "<p>Hello, {name}</p>"
items := ["a", "b"].map(x => html "<li>{x}</li>")
say html "{page}<ul>{items}</ul>"
```
Values in `html "..."` are made safe by themselves. A value cannot go into a script, a style, an `on...` attribute or an attribute without quotes, and a link that starts with `javascript:` becomes `#blocked`. `unsafe_html(text)` turns this off.

`html_response(page)`, `json_response(value)`, `redirect("/")`, `parse_form(request.body)`, `cookie(request, "name")`

Routes, uploads, live connections and HTTPS are in [web.md](web.md). See `examples/refund_desk.mdr` for a whole app with sign-in, sessions, forms and a database.

## Secrets
| Call | Use it for |
| --- | --- |
| `hash_password(text)`, `check_password(text, hashed)` | Passwords. Store only the hashed one |
| `random_token()` | Session keys and reset links. `random()` can be guessed, this cannot |
| `same_secret(a, b)` | Comparing secrets without giving hints through timing |
| `hmac_sha256(key, text)`, `sha256(text)` | Signatures and fingerprints. Not for passwords |
| `uuid()` | An id that nobody else has |
| `make_jwt`, `read_jwt` | Signed tokens for signing in. See [web.md](web.md) |

## Text and data
`"a1b22".find_all("[0-9]+")`, `.matches(pattern)`, `.capture(pattern)`, `.replace_pattern(pattern, by)`, `.index_of(part)`. A pattern that takes more than two seconds stops with an error. Write `\{` and `\}` for braces in a pattern.

`parse_csv(text)`, `to_csv(rows)`, `to_base64`, `from_base64`, `url_encode`, `url_decode`, `3.14159.fixed(2)`

## Time
`clock()` is now, in milliseconds. `iso_time(ms)` gives `2026-12-24T08:00:00.000Z` and `parse_time(text)` reads it back.

## Lists and maps
`take drop count chunk flatten zip` for lists and `pairs` for maps, besides those in [language.md](language.md).

## Bytes
`to_bytes(text)`, `bytes_from_base64(text)`, `read_bytes(path)`, `write_bytes(path, bytes)`, and on a value: `length() slice(a, b) text() base64() sha256()`. `text()` gives `nothing` if it is not proper text. `fetch(...)` puts them in `reply.bytes`, and `fetch(url, method: "PUT", bytes: picture)` sends them.

## Files and other programs
`read_file write_file append_file delete_file make_folder list_files is_folder file_exists`

```
result := try run_command("git", ["status", "--short"])
say result.output
```
`run_command` starts the program directly, without a shell, so a space or `;` in a value does no harm. `warn(text)` writes to the error output, and `exit(code)` ends the program.
