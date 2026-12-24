// The standard library, declared in Mendra itself. The code behind it is in runtime.js.
export const PRELUDE = `
type Request
  method: Text
  path: Text
  query: Map<Text, Text>
  body: Text
  headers: Map<Text, Text>?
  params: Map<Text, Text>?
  bytes: Bytes?

type Response
  status: Int
  body: Text
  kind: Text
  headers: Map<Text, Text>?
  bytes: Bytes?
  socket: fn(Socket)?

type Upload
  field: Text
  name: Text
  kind: Text
  content: Bytes

type Form
  fields: Map<Text, Text>
  files: List<Upload>

type Instruction
  id: Int
  kind: Text
  party: Text
  amount: Money?
  note: Text
  about: Text

type CommandResult
  code: Int
  output: Text
  errors: Text

type Pair<A, B>
  first: A
  second: B

pure extern fun Request_param(self: Request, name: Text) -> Text
pure extern fun Request_header(self: Request, name: Text) -> Text?
pure extern fun Request_token(self: Request) -> Text?
pure extern fun to_bytes(value: Text) -> Bytes
pure extern fun bytes_from_base64(value: Text) -> Bytes?
pure extern fun Bytes_length(self: Bytes) -> Int
pure extern fun Bytes_slice(self: Bytes, begin: Int, end: Int) -> Bytes
pure extern fun Bytes_text(self: Bytes) -> Text?
pure extern fun Bytes_base64(self: Bytes) -> Text
pure extern fun Bytes_sha256(self: Bytes) -> Text
extern fun read_bytes(path: Text) -> Bytes!
extern fun write_bytes(path: Text, content: Bytes) -> Nothing!
pure extern fun bytes_response(content: Bytes, kind: Text = "application/octet-stream", status: Int = 200) -> Response
pure extern fun parse_upload(request: Request) -> Form!
extern fun serve_file(request: Request, folder: Text, path: Text) -> Response
extern fun open_socket(request: Request, work: fn(Socket), origins: List<Text> = []) -> Response
extern fun Socket_send(self: Socket, message: Text) -> Bool
extern fun Socket_send_bytes(self: Socket, message: Bytes) -> Bool
extern fun Socket_receive(self: Socket) -> Text?
extern fun Socket_receive_bytes(self: Socket) -> Bytes?
extern fun Socket_close(self: Socket)
extern fun make_jwt<T>(claims: T, key: Text, minutes: Int = 60) -> Text
extern fun read_jwt<T>(kind: T, token: Text, key: Text) -> T!
extern fun connect_redis(url: Text) -> Redis!
extern fun Redis_get(self: Redis, key: Text) -> Text?!
extern fun Redis_set(self: Redis, key: Text, value: Text, seconds: Int = 0) -> Nothing!
extern fun Redis_delete(self: Redis, key: Text) -> Bool!
extern fun Redis_add(self: Redis, key: Text, by: Int = 1) -> Int!
extern fun Redis_expire(self: Redis, key: Text, seconds: Int) -> Bool!
extern fun Redis_push(self: Redis, list: Text, value: Text) -> Int!
extern fun Redis_pop(self: Redis, list: Text, seconds: Int = 0) -> Text?!
extern fun Redis_publish(self: Redis, channel: Text, message: Text) -> Int!
extern fun Redis_subscribe(self: Redis, channel: Text, work: fn(Text)) -> Nothing!
extern fun Redis_command(self: Redis, words: List<Text>) -> Json!
extern fun Redis_close(self: Redis)
extern fun connect_mongo(url: Text) -> Mongo!
extern fun Mongo_insert<T>(self: Mongo, collection: Text, value: T) -> Text!
extern fun Mongo_update(self: Mongo, collection: Text, filter: Json, change: Json) -> Int!
extern fun Mongo_delete(self: Mongo, collection: Text, filter: Json) -> Int!
extern fun Mongo_count(self: Mongo, collection: Text, filter: Json = json {}) -> Int!
extern fun Mongo_command(self: Mongo, command: Json) -> Json!
extern fun Mongo_close(self: Mongo)
pure extern fun parallel<T, U>(items: List<T>, work: fn(T) -> U) -> List<U>
extern fun cores() -> Int
pure extern fun from_json<T>(kind: T, source: Text) -> T!
extern fun connect(url: Text) -> Database!
extern fun Database_run(self: Database, query: Sql) -> Int!
extern fun Database_script(self: Database, query: Sql) -> Nothing!
extern fun Database_transaction<T>(self: Database, work: fn(Database) -> T!) -> T!
extern fun Database_close(self: Database)
pure extern fun unsafe_sql(source: Text) -> Sql
pure extern fun unsafe_html(source: Text) -> Html
pure extern fun join_html(parts: List<Html>) -> Html
pure extern fun html_response(page: Html, status: Int = 200) -> Response
pure extern fun json_response<T>(value: T, status: Int = 200) -> Response
pure extern fun redirect(address: Text) -> Response
pure extern fun parse_form(body: Text) -> Map<Text, Text>
pure extern fun cookie(request: Request, name: Text) -> Text?
extern fun hash_password(password: Text) -> Text
pure extern fun check_password(password: Text, hashed: Text) -> Bool
pure extern fun sha256(value: Text) -> Text
pure extern fun hmac_sha256(key: Text, value: Text) -> Text
pure extern fun same_secret(a: Text, b: Text) -> Bool
extern fun random_token(bytes: Int = 32) -> Text
extern fun uuid() -> Text
pure extern fun to_base64(value: Text) -> Text
pure extern fun from_base64(value: Text) -> Text?
pure extern fun url_encode(value: Text) -> Text
pure extern fun url_decode(value: Text) -> Text
pure extern fun iso_time(milliseconds: Int) -> Text
pure extern fun parse_time(value: Text) -> Int?
pure extern fun parse_csv(source: Text, separator: Text = ",") -> List<List<Text>>
pure extern fun to_csv(rows: List<List<Text>>, separator: Text = ",") -> Text
extern fun append_file(path: Text, content: Text) -> Nothing!
extern fun delete_file(path: Text) -> Nothing!
extern fun make_folder(path: Text) -> Nothing!
extern fun list_files(path: Text) -> List<Text>!
extern fun is_folder(path: Text) -> Bool
extern fun run_command(program: Text, arguments: List<Text>, input: Text = "") -> CommandResult!
extern fun warn(message: Text)
extern fun exit(code: Int)
pure extern fun text<T>(value: T) -> Text
pure extern fun int(source: Text) -> Int?
pure extern fun float(source: Text) -> Float?
pure extern fun date(source: Text) -> Date?
pure extern fun abs<N>(x: N) -> N
pure extern fun min<O>(a: O, b: O) -> O
pure extern fun max<O>(a: O, b: O) -> O
pure extern fun sqrt(x: Float) -> Float
pure extern fun pow(x: Float, y: Float) -> Float
pure extern fun sin(x: Float) -> Float
pure extern fun cos(x: Float) -> Float
pure extern fun log(x: Float) -> Float
pure extern fun floor(x: Float) -> Int
pure extern fun ceil(x: Float) -> Int
pure extern fun round(x: Float) -> Int
pure extern fun range(first: Int, last: Int) -> List<Int>
pure extern fun interest(amount: Money, rate: Float, begin: Date, end: Date) -> Money
pure extern fun to_json<T>(value: T) -> Text
pure extern fun parse_json(source: Text) -> Json!
extern fun today() -> Date
extern fun clock() -> Int
extern fun random() -> Float
extern fun args() -> List<Text>
extern fun ask(question: Text) -> Text
extern fun read_file(path: Text) -> Text!
extern fun write_file(path: Text, content: Text) -> Nothing!
extern fun file_exists(path: Text) -> Bool
extern fun serve(port: Int, handler: fn(Request) -> Response, domain: Text = "", email: Text = "", certificate: Text = "", key: Text = "", workers: Int = 1, limit: Int = 10000000)
extern fun fetch(url: Text, method: Text = "GET", body: Text = "", headers: Map<Text, Text> = {}, timeout: Int = 30000, bytes: Bytes? = nothing) -> Response!
extern fun sleep(milliseconds: Int)
extern fun wait_all<T>(tasks: List<Task<T>>) -> List<T>
extern fun env(name: Text) -> Text?
extern fun balance(party: Text, currency: Text) -> Money
extern fun notices(party: Text) -> List<Text>
extern fun reviews() -> List<Text>
extern fun beyond_repair() -> List<Text>
extern fun recheck(why: Text) -> Int
extern fun history() -> List<Text>
extern fun instructions() -> List<Instruction>
extern fun mark_done(id: Int)

pure extern fun Text_length(self: Text) -> Int
pure extern fun Text_is_empty(self: Text) -> Bool
pure extern fun Text_upper(self: Text) -> Text
pure extern fun Text_lower(self: Text) -> Text
pure extern fun Text_trim(self: Text) -> Text
pure extern fun Text_split(self: Text, by: Text) -> List<Text>
pure extern fun Text_contains(self: Text, part: Text) -> Bool
pure extern fun Text_starts_with(self: Text, part: Text) -> Bool
pure extern fun Text_ends_with(self: Text, part: Text) -> Bool
pure extern fun Text_replace(self: Text, part: Text, by: Text) -> Text
pure extern fun Text_slice(self: Text, begin: Int, end: Int) -> Text
pure extern fun Text_chars(self: Text) -> List<Text>
pure extern fun Text_lines(self: Text) -> List<Text>
pure extern fun Text_repeat(self: Text, times: Int) -> Text
pure extern fun Text_pad_left(self: Text, width: Int, fill: Text = " ") -> Text
pure extern fun Text_pad_right(self: Text, width: Int, fill: Text = " ") -> Text
pure extern fun Text_index_of(self: Text, part: Text) -> Int?
pure extern fun Text_matches(self: Text, pattern: Text) -> Bool
pure extern fun Text_find_all(self: Text, pattern: Text) -> List<Text>
pure extern fun Text_capture(self: Text, pattern: Text) -> List<Text>?
pure extern fun Text_replace_pattern(self: Text, pattern: Text, by: Text) -> Text
pure extern fun Float_fixed(self: Float, places: Int) -> Text
pure extern fun List_take<T>(self: List<T>, count: Int) -> List<T>
pure extern fun List_drop<T>(self: List<T>, count: Int) -> List<T>
pure extern fun List_count<T>(self: List<T>, check: fn(T) -> Bool) -> Int
pure extern fun List_chunk<T>(self: List<T>, size: Int) -> List<List<T>>
pure extern fun List_flatten<T>(self: List<List<T>>) -> List<T>
pure extern fun List_zip<T, U>(self: List<T>, other: List<U>) -> List<Pair<T, U>>
pure extern fun Map_pairs<K, V>(self: Map<K, V>) -> List<Pair<K, V>>
pure extern fun List_length<T>(self: List<T>) -> Int
pure extern fun List_is_empty<T>(self: List<T>) -> Bool
pure extern fun List_first<T>(self: List<T>) -> T?
pure extern fun List_last<T>(self: List<T>) -> T?
pure extern fun List_at<T>(self: List<T>, index: Int) -> T?
pure extern fun List_add<T>(self: List<T>, item: T) -> List<T>
pure extern fun List_map<T, U>(self: List<T>, change: fn(T) -> U) -> List<U>
pure extern fun List_keep<T>(self: List<T>, check: fn(T) -> Bool) -> List<T>
pure extern fun List_fold<T, U>(self: List<T>, begin: U, step: fn(U, T) -> U) -> U
pure extern fun List_any<T>(self: List<T>, check: fn(T) -> Bool) -> Bool
pure extern fun List_all<T>(self: List<T>, check: fn(T) -> Bool) -> Bool
pure extern fun List_find<T>(self: List<T>, check: fn(T) -> Bool) -> T?
pure extern fun List_contains<T>(self: List<T>, item: T) -> Bool
pure extern fun List_sort<O>(self: List<O>) -> List<O>
pure extern fun List_sort_by<T, O>(self: List<T>, key: fn(T) -> O) -> List<T>
pure extern fun List_reverse<T>(self: List<T>) -> List<T>
pure extern fun List_join<T>(self: List<T>, between: Text) -> Text
pure extern fun List_slice<T>(self: List<T>, begin: Int, end: Int) -> List<T>
pure extern fun List_unique<T>(self: List<T>) -> List<T>
pure extern fun List_total<N>(self: List<N>, begin: N) -> N
pure extern fun List_group_by<T, K>(self: List<T>, key: fn(T) -> K) -> Map<K, List<T>>
pure extern fun Map_length<K, V>(self: Map<K, V>) -> Int
pure extern fun Map_get<K, V>(self: Map<K, V>, key: K) -> V?
pure extern fun Map_put<K, V>(self: Map<K, V>, key: K, value: V) -> Map<K, V>
pure extern fun Map_remove<K, V>(self: Map<K, V>, key: K) -> Map<K, V>
pure extern fun Map_has<K, V>(self: Map<K, V>, key: K) -> Bool
pure extern fun Map_keys<K, V>(self: Map<K, V>) -> List<K>
pure extern fun Map_values<K, V>(self: Map<K, V>) -> List<V>
pure extern fun Date_year(self: Date) -> Int
pure extern fun Date_month(self: Date) -> Int
pure extern fun Date_day(self: Date) -> Int
pure extern fun Date_weekday(self: Date) -> Text
pure extern fun Money_currency(self: Money) -> Text
pure extern fun Json_get(self: Json, key: Text) -> Json?
pure extern fun Json_text(self: Json) -> Text?
pure extern fun Json_int(self: Json) -> Int?
pure extern fun Json_float(self: Json) -> Float?
pure extern fun Json_bool(self: Json) -> Bool?
pure extern fun Json_list(self: Json) -> List<Json>?
`;
