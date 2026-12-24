# Web servers

```
type NewUser
  name: Text

fun add_user(request: Request) -> Response!
  user := from_json(NewUser, request.body) else why => NewUser("")
  if user.name.is_empty()
    give json_response({"error": "Give a name"}, 400)
  give json_response({"message": "Welcome, {user.name}"}, 201)

app := router()
  .get("/", r => html_response(html "<h1>Hello</h1>"))
  .get("/users/:id", r => json_response({"id": r.param("id")}))
  .post("/users", add_user)
  .files("/", "public")

app.listen(8080)
```

## Routes
| Write | Meaning |
| --- | --- |
| `.get .post .put .patch .delete` | An address and the function that answers it |
| `"/users/:id"` | Any one part. Read it with `request.param("id")` |
| `"/docs/*rest"` | Everything after it. Used only if no other route fits, wherever you write it |
| `.files("/", "public")` | The files of a folder. Never anything outside it, and no names that start with a dot |
| `.socket("/chat", work)` | A live connection |
| `.before(check)` | Runs first for every request. `nothing` lets it pass, a `Response` stops it |
| `.cors(["https://my-site.com"])` | Lets pages of another website call this server |
| `.on_problem(work)` | Your own page for failures |

If a function fails, the visitor gets "Something went wrong" with status 500 and the reason goes to your log, so no secret can leak. Give a 400 yourself when the visitor made the mistake, as above.

`request` has `method`, `path`, `query`, `body`, `headers` and `bytes`, and the functions `param(name)`, `header(name)` and `token()`. To test without a network: `app.answer(Request("GET", "/users/7", {}, ""))`.

## Signing in with tokens (JWT)
```
type Visitor
  name: Text

key := env("APP_KEY") else random_token()      # 32 characters or more. Keep it secret
token := make_jwt(Visitor("Asha"), key, minutes: 60)
visitor := read_jwt(Visitor, token, key) else why => Visitor("")
```
For an API, visitors send `Authorization: Bearer ...`, and `request.token()` gives it to you. `read_jwt` accepts only the HS256 kind, signed with your key, that has an end and is not past it. A token cannot be taken back before it ends, so keep them short. Anybody can read what is inside one. Google and other services sign in another way (RS256), which is not supported yet.

A check for every private address:
```
type Person
  name: Text

secret := "change me to 32 characters or more"
fun signed_in(request: Request) -> Response?
  if not request.path.starts_with("/private")
    give nothing
  person := read_jwt(Person, request.token() else "", secret) else why => Person("")
  give if person.name.is_empty() then json_response({"error": "Sign in first"}, 401) else nothing

app := router().before(signed_in)
```

## Uploads
```
fun upload(request: Request) -> Response!
  form := parse_upload(request) else why => Form({}, [])
  loop file in form.files
    try write_bytes("uploads/{uuid()}", file.content)
  give json_response({"saved": form.files.length()})

app := router().post("/upload", upload)
```
Each file has `field`, `name`, `kind` and `content`. The name and the kind are what the visitor's browser said, so do not trust them: save under a name of your own. Requests may hold 10 MB; change it with `app.listen(8080, limit: 50_000_000)`. An upload is kept in memory while you work on it.

`bytes_response(content, "image/png")` sends bytes. `serve_file(request, "folder", "name.pdf")` sends one file, with parts and caching, so videos can be skipped through.

## Live connections (WebSockets)
```
people: List<Socket> := []

fun chat(me: Socket, request: Request)
  people = people.add(me)
  loop
    message := me.receive()
    if message is nothing
      stop
    loop p in people
      p.send(message)
  people = people.keep(p => p != me)

app := router().socket("/chat", chat)
```
`receive()` waits for a message and gives `nothing` when the visitor has gone. `send` gives `false` if they have. A visitor who reads too slowly is let go, so others never wait. `send_bytes` and `receive_bytes` carry raw data, up to 4 MB a message.

Only pages from your own address may connect. Add others with `.socket("/chat", chat, origins: ["https://my-site.com"])`.

`examples/chat` is a whole chat with accounts and photos.

## HTTPS
```
app.listen(443, domain: "example.com, www.example.com", email: "me@example.com")
```
That is all. Mendra gets a free certificate from Let's Encrypt, renews it, and sends visitors from `http://` to `https://`. The domain must already point to this computer, ports 80 and 443 must be open, and you accept [their terms](https://letsencrypt.org/repository/) by using it. Certificates are kept in the folder `certificates`; keep it between restarts, because Let's Encrypt limits how many you can ask for.

With a certificate of your own: `app.listen(443, certificate: "cert.pem", key: "key.pem")`. A new file is picked up without a restart.

Ports below 1024 need permission: `sudo setcap cap_net_bind_service=+ep ~/.local/bin/mendra`, or the same for a program you built.

Behind HTTPS, add `; Secure` to your cookies.

## Several processor cores
```
app.listen(8080, workers: 0)      # one for each core, or say how many
```
Each worker is a program of its own that shares only the port. A worker that crashes is started again. So:

- Names you change, such as `people` above, are separate in each worker. Share through a database, or through Redis `publish` and `subscribe`.
- A program that uses facts and decisions needs `workers: 1`, because they live in one place.
- Tasks started before `listen` go on in the first worker only.

## Stopping
On Ctrl-C or a stop signal, the server takes no new visitors, finishes what has begun (up to 10 seconds) and ends.

## Not there yet
HTTP/2, answers sent bit by bit, compression, and limits on how often one visitor may ask.
