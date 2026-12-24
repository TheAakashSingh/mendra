// The standard library, declared in Mendra itself. The code behind it is in runtime.js.
export const PRELUDE = `
type Request
  method: Text
  path: Text
  query: Map<Text, Text>
  body: Text
  headers: Map<Text, Text>?

type Response
  status: Int
  body: Text
  kind: Text
  headers: Map<Text, Text>?

type Instruction
  id: Int
  kind: Text
  party: Text
  amount: Money?
  note: Text
  about: Text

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
extern fun serve(port: Int, handler: fn(Request) -> Response)
extern fun fetch(url: Text, method: Text = "GET", body: Text = "", headers: Map<Text, Text> = {}, timeout: Int = 30000) -> Response!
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
