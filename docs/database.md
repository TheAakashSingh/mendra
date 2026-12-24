# Databases

PostgreSQL and SQLite are built in. There is nothing to install or add.

```
type Product
  id: Int
  name: Text
  price: Money
  note: Text?

db := try connect("sqlite:shop.db")
try db.script(sql "create table if not exists product (id integer primary key, name text not null, price text not null, note text)")

name := "Lamp"
try db.run(sql "insert into product (name, price) values ({name}, {20 USD})")

products := try db.all(Product, sql "select * from product where name = {name}")
loop p in products
  say "{p.name} costs {p.price}"

how_many := try db.one(Int, sql "select count(*) from product")
```

## Addresses
| Address | Meaning |
| --- | --- |
| `sqlite:shop.db` | A file |
| `sqlite::memory:` | Only while the program runs. Good for tests |
| `postgres://user:password@host:5432/name` | A PostgreSQL server |

Keep the address out of your code: `connect(env("DATABASE_URL") else "sqlite:shop.db")`. Write a special character in a password as `%40` and so on.

**Security of the connection.** Mendra asks for encryption and checks the server's certificate, unless the server is on this computer. You can add:

- `?sslmode=verify-full` or `require`: always encrypted and always checked, even on this computer
- `?sslmode=disable`: no encryption, for a private network
- `?sslmode=encrypted`: encrypted, but the certificate is **not** checked, so somebody in between could pretend to be your database
- `&timeout=5000`: give up on a query after 5 seconds. The default is 30

If your provider signs its own certificates, put its certificate file in the variable `SSL_CERT_FILE`.

## Values cannot break a query
`sql "... {name}"` is not a text. It keeps the query and its values apart, and the database gets them separately. So a name like `'; drop table product; --` is only a strange name. A plain text is refused where a query is needed, so this mistake cannot be made by accident.

- A list becomes several values: `where id in ({ids})`. An empty list matches nothing.
- A query can hold another: `sql "{base} order by name"`.
- Do not put quotes around `{ }`. The checker tells you if you do.
- If PostgreSQL cannot guess a type, say it: `{x}::int`.
- Names of tables and columns cannot be values. For those there is `unsafe_sql(text)`. Never give it anything a visitor typed.

## Asking and changing
| Call | Gives |
| --- | --- |
| `db.all(Type, sql "...")` | every row, as `List<Type>` |
| `db.one(Type, sql "...")` | the first row, or `nothing` |
| `db.run(sql "...")` | how many rows were changed |
| `db.script(sql "...; ...")` | nothing. For several commands without values |

`Type` can be your own type, whose fields are found by column name, or `Int`, `Float`, `Text`, `Bool`, `Date` or `Money` for one column. If a column can be null, the field must be `T?`. A wrong or missing column is a clear failure, not a surprise later.

`Money` is stored as text such as `12.50 USD`. To add it up inside the database, keep the number and the currency in columns of their own.

## All or nothing
```
fun move(db: Database, a: Int, b: Int, amount: Int) -> Nothing!
  try db.transaction(tx => try move_inside(tx, a, b, amount))

fun move_inside(tx: Database, a: Int, b: Int, amount: Int) -> Nothing!
  changed := try tx.run(sql "update account set coins = coins - {amount} where id = {a} and coins >= {amount}")
  if changed == 0
    fail "There are not enough coins"
  try tx.run(sql "update account set coins = coins + {amount} where id = {b}")
```
If the function fails or crashes, everything in it is undone. A transaction inside a transaction can be undone on its own. Inside, always use `tx`, not `db`.

## Many tasks at once
A `Database` can be shared by every task. PostgreSQL gets up to 10 connections, and a dropped one is replaced. A query that was under way when a connection dropped fails, because nobody can know whether it was done. SQLite handles one query at a time.

## Not there yet
Raw bytes, arrays as columns, `copy`, listening for notifications, and reading a very large result row by row. `db.all` keeps the whole result in memory.
