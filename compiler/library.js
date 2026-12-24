// The part of the library that is written in Mendra itself. It is loaded only when a program uses one of its names.
const WEB = `
share type Route
  method: Text
  path: List<Text>
  work: fn(Request) -> Response!

share type Router
  routes: List<Route>
  checks: List<fn(Request) -> Response?!>
  problem: fn(Text, Request) -> Response
  origins: List<Text>

share fun router() -> Router
  give Router([], [], (why, request) => hide(why, request), [])

fun hide(why: Text, request: Request) -> Response
  warn("{request.method} {request.path}: {why}")
  give json_response({"error": "Something went wrong"}, 500)

fun pieces(path: Text) -> List<Text>
  give path.split("/").keep(x => not x.is_empty())

share fun on(app: Router, method: Text, path: Text, work: fn(Request) -> Response!) -> Router
  give app with (routes: app.routes.add(Route(method, pieces(path), work)))

share fun get(app: Router, path: Text, work: fn(Request) -> Response!) -> Router
  give on(app, "GET", path, work)

share fun post(app: Router, path: Text, work: fn(Request) -> Response!) -> Router
  give on(app, "POST", path, work)

share fun put(app: Router, path: Text, work: fn(Request) -> Response!) -> Router
  give on(app, "PUT", path, work)

share fun patch(app: Router, path: Text, work: fn(Request) -> Response!) -> Router
  give on(app, "PATCH", path, work)

share fun delete(app: Router, path: Text, work: fn(Request) -> Response!) -> Router
  give on(app, "DELETE", path, work)

share fun socket(app: Router, path: Text, work: fn(Socket, Request), origins: List<Text> = []) -> Router
  give on(app, "GET", path, request => open_socket(request, s => work(s, request), origins))

share fun files(app: Router, path: Text, folder: Text) -> Router
  give on(app, "GET", path + "/*file", request => serve_file(request, folder, request.param("file")))

share fun before(app: Router, check: fn(Request) -> Response?!) -> Router
  give app with (checks: app.checks.add(check))

share fun on_problem(app: Router, work: fn(Text, Request) -> Response) -> Router
  give app with (problem: work)

share fun cors(app: Router, origins: List<Text>) -> Router
  give app with (origins: app.origins + origins)

fun match_path(path: List<Text>, parts: List<Text>) -> Map<Text, Text>?
  found: Map<Text, Text> := {}
  loop i from 0 to path.length() - 1
    piece := path[i]
    if piece.starts_with("*")
      give found.put(piece.slice(1, piece.length()), parts.drop(i).join("/"))
    if i >= parts.length()
      give nothing
    if piece.starts_with(":")
      found = found.put(piece.slice(1, piece.length()), parts[i])
    else if piece != parts[i]
      give nothing
  give if path.length() == parts.length() then found else nothing

fun wide(route: Route) -> Bool
  give route.path.any(x => x.starts_with("*"))

fun reach(app: Router, request: Request) -> Response!
  loop check in app.checks
    early := try check(request)
    if early is not nothing
      give early
  parts := pieces(request.path)
  want := if request.method == "HEAD" then "GET" else request.method
  allowed: List<Text> := []
  # an address that ends in *name takes only what no other address wants
  loop route in app.routes.keep(x => not wide(x)) + app.routes.keep(x => wide(x))
    found := match_path(route.path, parts)
    if found is not nothing
      if route.method == want
        give try route.work(request with (params: found))
      allowed = allowed.add(route.method)
  if allowed.is_empty()
    give json_response({"error": "Not found"}, 404)
  give json_response({"error": "This address does not take {request.method}"}, 405) with (headers: {"allow": allowed.unique().join(", ")})

share fun answer(app: Router, request: Request) -> Response
  origin := request.header("origin") else ""
  open := not origin.is_empty() and (origin in app.origins or "*" in app.origins)
  if open and request.method == "OPTIONS" and request.header("access-control-request-method") is not nothing
    give Response(204, "", "", {"access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE", "access-control-allow-headers": request.header("access-control-request-headers") else "content-type", "access-control-max-age": "600", "vary": "origin"})
  response := reach(app, request) else why => app.problem(why, request)
  if not open
    give response
  give response with (headers: (response.headers else {}).put("access-control-allow-origin", origin).put("vary", "origin"))

share fun listen(app: Router, port: Int, domain: Text = "", email: Text = "", certificate: Text = "", key: Text = "", workers: Int = 1, limit: Int = 10000000)
  serve(port, request => answer(app, request), domain, email, certificate, key, workers, limit)
`;
export const LIBRARY = { 'std:web': { source: WEB.trim() + '\n', names: ['router', 'Router'] } };
